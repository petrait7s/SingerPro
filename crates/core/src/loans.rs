//! Loans TAKEN by the shop: bank loans repaid by a reducing-balance EMI schedule, and personal loans repaid
//! flexibly. Everything is integer paisa; schedule, payments and allocations are append-only; every money
//! movement posts one balanced, idempotent journal (`loan:{id}`, `loan_payment:{id}`).
//!
//! Accounting policy (docs/ACCOUNTING_POLICY.md):
//! - Loan received:  Dr Cash/Bank/Wallet   Cr 2400 Bank Loans / 2410 Personal Loans
//! - Opening loan:   Dr 3000 Opening Equity Cr 2400/2410 (a loan that existed before Singer Pro)
//! - Processing fee: Dr 6930 Loan Fees     Cr Cash/Bank/Wallet
//! - Repayment:      Dr 2400/2410 (principal) + Dr 6940 Interest   Cr Cash/Bank/Wallet
//! - Interest is recognised when paid; early settlement waives interest not yet due (nothing to post).

use crate::accounting::{self, code, cr, dr, PostIn};
use crate::audit;
use crate::authz::{perm, Principal};
use crate::money::Money;
use crate::{sequence, time, CoreError, CoreResult, Id};
use chrono::{Duration, Months, NaiveDate};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::{SqliteConnection, SqlitePool};

const RECEIVE_METHODS: &[&str] = &["cash", "bank", "mobile_wallet"];
const PAY_METHODS: &[&str] = &["cash", "bank", "mobile_wallet", "cheque", "other"];

// ------------------------------------------------------------------ schedule maths

fn round_div(num: i128, den: i128) -> i64 {
    // half away from zero
    let q = (num.abs() * 2 + den) / (den * 2);
    (if num < 0 { -q } else { q }) as i64
}

fn period_den(frequency: &str) -> i128 {
    if frequency == "weekly" {
        520_000
    } else {
        120_000
    }
}

fn period_interest(balance: i64, rate_bp: i64, den: i128) -> i64 {
    round_div(balance as i128 * rate_bp as i128, den)
}

/// Balance left after `n` periods paying `emi` (may go negative).
fn amortise(principal: i64, rate_bp: i64, den: i128, n: i64, emi: i64) -> i64 {
    let mut bal = principal;
    for _ in 0..n {
        let i = period_interest(bal, rate_bp, den);
        bal -= emi - i;
        if bal <= 0 {
            return bal;
        }
    }
    bal
}

/// Smallest whole-paisa instalment that repays the loan in `n` periods (exact integer search,
/// identical on every platform).
pub fn emi_amount(principal: i64, rate_bp: i64, frequency: &str, n: i64) -> i64 {
    let den = period_den(frequency);
    let mut lo = (principal + n - 1) / n;
    let mut hi = principal + round_div(principal as i128 * rate_bp as i128 * n as i128, den) + 1;
    while lo < hi {
        let mid = lo + (hi - lo) / 2;
        if amortise(principal, rate_bp, den, n, mid) <= 0 {
            hi = mid;
        } else {
            lo = mid + 1;
        }
    }
    lo
}

#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct ScheduleRow {
    pub seq: i64,
    pub due_date: String,
    pub principal: i64,
    pub interest: i64,
}

/// Reducing-balance EMI schedule. The final row takes whatever principal is left, so principal sums exactly.
pub fn build_schedule(
    principal: i64,
    rate_bp: i64,
    frequency: &str,
    n: i64,
    first_due: NaiveDate,
) -> CoreResult<Vec<ScheduleRow>> {
    let den = period_den(frequency);
    let emi = emi_amount(principal, rate_bp, frequency, n);
    let mut bal = principal;
    let mut out = Vec::with_capacity(n as usize);
    for i in 0..n {
        let interest = period_interest(bal, rate_bp, den);
        let pr = if i == n - 1 {
            bal
        } else {
            (emi - interest).clamp(0, bal)
        };
        bal -= pr;
        let d = if frequency == "weekly" {
            first_due + Duration::days(7 * i)
        } else {
            first_due
                .checked_add_months(Months::new(i as u32))
                .ok_or_else(|| CoreError::Validation("date out of range".into()))?
        };
        out.push(ScheduleRow {
            seq: i + 1,
            due_date: d.to_string(),
            principal: pr,
            interest,
        });
    }
    Ok(out)
}

// ------------------------------------------------------------------ input

#[derive(Debug, Clone, Deserialize)]
pub struct LoanIn {
    /// bank | personal
    pub kind: String,
    pub lender: String,
    #[serde(default)]
    pub lender_contact: String,
    #[serde(default)]
    pub account_ref: String,
    #[serde(default)]
    pub purpose: String,
    pub principal: i64,
    /// Annual rate in basis points (1100 = 11%).
    pub rate_bp: i64,
    /// emi | flexible
    pub repayment: String,
    pub term_count: Option<i64>,
    pub frequency: Option<String>,
    pub first_due_date: Option<String>,
    pub taken_on: String,
    /// received (money came in now) | opening (loan existed before Singer Pro)
    pub funding: String,
    pub received_method: Option<String>,
    #[serde(default)]
    pub processing_fee: i64,
    #[serde(default)]
    pub notes: String,
    pub client_key: String,
}

fn date(label: &str, s: &str) -> CoreResult<NaiveDate> {
    NaiveDate::parse_from_str(s.trim(), "%Y-%m-%d")
        .map_err(|_| CoreError::Validation(format!("{label}: '{s}' is not a date (YYYY-MM-DD)")))
}

fn text(label: &str, s: &str, max: usize, required: bool) -> CoreResult<String> {
    let t = s.trim().to_string();
    if required && t.is_empty() {
        return Err(CoreError::Validation(format!("{label} is required")));
    }
    if t.chars().count() > max {
        return Err(CoreError::Validation(format!(
            "{label}: at most {max} characters"
        )));
    }
    Ok(t)
}

struct Clean {
    lender: String,
    lender_contact: String,
    account_ref: String,
    purpose: String,
    notes: String,
    taken: NaiveDate,
    schedule: Vec<ScheduleRow>,
}

fn validate(l: &LoanIn) -> CoreResult<Clean> {
    if !["bank", "personal"].contains(&l.kind.as_str()) {
        return Err(CoreError::Validation(
            "loan type must be bank or personal".into(),
        ));
    }
    let lender = text("lender", &l.lender, 120, true)?;
    if l.principal <= 0 {
        return Err(CoreError::Validation(
            "amount borrowed must be more than zero".into(),
        ));
    }
    if l.principal > 1_000_000_000_000 {
        return Err(CoreError::Validation("amount borrowed is too large".into()));
    }
    if !(0..=10_000).contains(&l.rate_bp) {
        return Err(CoreError::Validation(
            "interest rate must be between 0% and 100% a year".into(),
        ));
    }
    let taken = date("date taken", &l.taken_on)?;
    if taken > time::today_dhaka() {
        return Err(CoreError::Validation(
            "the date taken cannot be in the future".into(),
        ));
    }
    match l.funding.as_str() {
        "received" => {
            let m = l.received_method.as_deref().unwrap_or("");
            if !RECEIVE_METHODS.contains(&m) {
                return Err(CoreError::Validation(
                    "choose where the money was received (cash, bank or mobile wallet)".into(),
                ));
            }
        }
        "opening" => {
            if l.received_method.is_some() {
                return Err(CoreError::Validation(
                    "an opening loan was received before Singer Pro; do not choose a receiving account".into(),
                ));
            }
            if l.processing_fee != 0 {
                return Err(CoreError::Validation(
                    "fees of an opening loan were paid before Singer Pro; enter 0".into(),
                ));
            }
        }
        _ => {
            return Err(CoreError::Validation(
                "funding must be received or opening".into(),
            ))
        }
    }
    if l.processing_fee < 0 || l.processing_fee >= l.principal {
        return Err(CoreError::Validation(
            "processing fee must be zero or more and less than the amount borrowed".into(),
        ));
    }
    let schedule = match l.repayment.as_str() {
        "emi" => {
            let n = l.term_count.unwrap_or(0);
            if !(1..=360).contains(&n) {
                return Err(CoreError::Validation(
                    "number of instalments must be 1 to 360".into(),
                ));
            }
            let f = l.frequency.as_deref().unwrap_or("");
            if !["monthly", "weekly"].contains(&f) {
                return Err(CoreError::Validation(
                    "frequency must be monthly or weekly".into(),
                ));
            }
            let first = date("first due date", l.first_due_date.as_deref().unwrap_or(""))?;
            if first <= taken {
                return Err(CoreError::Validation(
                    "the first instalment must fall due after the date taken".into(),
                ));
            }
            build_schedule(l.principal, l.rate_bp, f, n, first)?
        }
        "flexible" => {
            if l.term_count.is_some() || l.frequency.is_some() || l.first_due_date.is_some() {
                return Err(CoreError::Validation(
                    "a flexible loan has no instalment schedule; leave term, frequency and first due empty".into(),
                ));
            }
            vec![]
        }
        _ => {
            return Err(CoreError::Validation(
                "repayment must be emi or flexible".into(),
            ))
        }
    };
    Ok(Clean {
        lender,
        lender_contact: text("lender contact", &l.lender_contact, 120, false)?,
        account_ref: text("loan account number", &l.account_ref, 60, false)?,
        purpose: text("purpose", &l.purpose, 200, false)?,
        notes: text("notes", &l.notes, 1000, false)?,
        taken,
        schedule,
    })
}

#[derive(Debug, Serialize)]
pub struct LoanPreview {
    pub installment: i64,
    pub total_interest: i64,
    pub total_payable: i64,
    pub rows: Vec<ScheduleRow>,
}

/// What the loan will cost, computed by the same code that stores the schedule.
pub fn preview(p: &Principal, l: &LoanIn) -> CoreResult<LoanPreview> {
    p.require(perm::LOANS_VIEW)?;
    let c = validate(l)?;
    let total_interest = c.schedule.iter().map(|r| r.interest).sum();
    Ok(LoanPreview {
        installment: c
            .schedule
            .first()
            .map(|r| r.principal + r.interest)
            .unwrap_or(0),
        total_interest,
        total_payable: l.principal + total_interest,
        rows: c.schedule,
    })
}

fn payable_account(kind: &str) -> &'static str {
    if kind == "bank" {
        code::BANK_LOANS
    } else {
        code::PERSONAL_LOANS
    }
}

// ------------------------------------------------------------------ create

pub async fn create_loan(pool: &SqlitePool, p: &Principal, l: LoanIn) -> CoreResult<Id> {
    p.require(perm::LOANS_MANAGE)?;
    let key = l.client_key.trim().to_string();
    if key.is_empty() || key.len() > 64 {
        return Err(CoreError::Validation("missing submission key".into()));
    }
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    if let Some(id) = sqlx::query_scalar::<_, String>("SELECT id FROM loans WHERE client_key = ?")
        .bind(&key)
        .fetch_optional(&mut *tx)
        .await?
    {
        return Id::parse(&id);
    }
    let c = validate(&l)?;
    if l.received_method.as_deref() == Some("cash") {
        crate::cash::require_open_if_configured(&mut tx).await?;
    }
    sequence::ensure(&mut tx, "loan", "LN-", 6).await?;
    let number = sequence::next(&mut tx, "loan").await?;
    let id = Id::new();
    let lid = id.to_string();
    let (n, f, first) = if l.repayment == "emi" {
        (
            l.term_count,
            l.frequency.clone(),
            l.first_due_date.clone().map(|s| s.trim().to_string()),
        )
    } else {
        (None, None, None)
    };
    sqlx::query("INSERT INTO loans (id, number, kind, lender, lender_contact, account_ref, purpose, principal, rate_bp, repayment, term_count, frequency, first_due_date, taken_on, funding, received_method, processing_fee, notes, client_key, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(&lid).bind(&number).bind(&l.kind).bind(&c.lender).bind(&c.lender_contact).bind(&c.account_ref).bind(&c.purpose)
        .bind(l.principal).bind(l.rate_bp).bind(&l.repayment).bind(n).bind(&f).bind(&first)
        .bind(c.taken.to_string()).bind(&l.funding).bind(&l.received_method).bind(l.processing_fee).bind(&c.notes)
        .bind(&key).bind(p.user_id.to_string()).bind(time::now_utc_string())
        .execute(&mut *tx).await?;
    for r in &c.schedule {
        sqlx::query("INSERT INTO loan_schedule (id, loan_id, seq, due_date, principal, interest) VALUES (?, ?, ?, ?, ?, ?)")
            .bind(Id::new().to_string()).bind(&lid).bind(r.seq).bind(&r.due_date).bind(r.principal).bind(r.interest)
            .execute(&mut *tx).await?;
    }
    post_loan(&mut tx, &lid).await?;
    audit::log(
        &mut tx,
        p,
        "loan.created",
        "loan",
        &lid,
        json!({"number": number, "kind": l.kind, "lender": c.lender, "principal": l.principal, "rate_bp": l.rate_bp, "repayment": l.repayment, "funding": l.funding}),
    )
    .await?;
    tx.commit().await?;
    Ok(id)
}

pub(crate) async fn post_loan(conn: &mut SqliteConnection, lid: &str) -> CoreResult<()> {
    type R = (
        String,
        String,
        i64,
        String,
        Option<String>,
        i64,
        String,
        String,
    );
    let (number, kind, principal, funding, method, fee, taken, lender): R = sqlx::query_as(
        "SELECT number, kind, principal, funding, received_method, processing_fee, taken_on, lender FROM loans WHERE id = ?",
    )
    .bind(lid)
    .fetch_one(&mut *conn)
    .await?;
    let payable = payable_account(&kind);
    let memo = format!("{number}: loan from {lender}");
    let mut lines = vec![cr(payable, principal, "Loan principal")];
    if funding == "opening" {
        lines.push(dr(
            code::OPENING_EQUITY,
            principal,
            "Loan existing at start",
        ));
    } else {
        let acct = accounting::method_account(method.as_deref().unwrap_or("cash"));
        lines.push(dr(acct, principal, "Loan received"));
        if fee > 0 {
            lines.push(dr(code::LOAN_FEES, fee, "Processing fee"));
            lines.push(cr(acct, fee, "Processing fee paid"));
        }
    }
    accounting::post(
        conn,
        &PostIn {
            key: &format!("loan:{lid}"),
            date: &taken,
            memo: &memo,
            source_type: "loan",
            source_id: lid,
            lines,
            reverses: None,
            actor: None,
        },
    )
    .await?;
    Ok(())
}

pub(crate) async fn post_payment(conn: &mut SqliteConnection, pid: &str) -> CoreResult<()> {
    type R = (
        String,
        i64,
        i64,
        String,
        String,
        String,
        String,
        Option<String>,
    );
    let (receipt, principal, interest, method, paid_on, kind, number, reverses): R = sqlx::query_as(
        "SELECT p.receipt_no, p.principal_part, p.interest_part, p.method, p.paid_on, l.kind, l.number, p.reverses_id FROM loan_payments p JOIN loans l ON l.id = p.loan_id WHERE p.id = ?",
    )
    .bind(pid)
    .fetch_one(&mut *conn)
    .await?;
    let payable = payable_account(&kind);
    let cash = accounting::method_account(&method);
    let (pa, ia) = (principal.abs(), interest.abs());
    let lines = if reverses.is_none() {
        vec![
            dr(payable, pa, "Principal repaid"),
            dr(code::LOAN_INTEREST, ia, "Interest paid"),
            cr(cash, pa + ia, "Paid to lender"),
        ]
    } else {
        vec![
            cr(payable, pa, "Principal repayment reversed"),
            cr(code::LOAN_INTEREST, ia, "Interest payment reversed"),
            dr(cash, pa + ia, "Payment reversed"),
        ]
    };
    accounting::post(
        conn,
        &PostIn {
            key: &format!("loan_payment:{pid}"),
            date: &paid_on,
            memo: &format!(
                "{number}: {}{receipt}",
                if reverses.is_some() {
                    "reversal "
                } else {
                    "repayment "
                }
            ),
            source_type: "loan_payment",
            source_id: pid,
            lines,
            reverses: None,
            actor: None,
        },
    )
    .await?;
    Ok(())
}

pub(crate) async fn ensure_posted(pool: &SqlitePool) -> CoreResult<u64> {
    let mut n = 0;
    let loans: Vec<String> = sqlx::query_scalar("SELECT id FROM loans WHERE NOT EXISTS (SELECT 1 FROM journal_entries WHERE posting_key = 'loan:' || loans.id) ORDER BY created_at").fetch_all(pool).await?;
    for id in loans {
        let mut tx = pool.begin().await?;
        post_loan(&mut tx, &id).await?;
        tx.commit().await?;
        n += 1;
    }
    let pays: Vec<String> = sqlx::query_scalar("SELECT id FROM loan_payments WHERE NOT EXISTS (SELECT 1 FROM journal_entries WHERE posting_key = 'loan_payment:' || loan_payments.id) ORDER BY created_at").fetch_all(pool).await?;
    for id in pays {
        let mut tx = pool.begin().await?;
        post_payment(&mut tx, &id).await?;
        tx.commit().await?;
        n += 1;
    }
    Ok(n)
}

// ------------------------------------------------------------------ state

#[derive(Debug, Clone, sqlx::FromRow)]
struct LoanRec {
    id: String,
    number: String,
    kind: String,
    lender: String,
    lender_contact: String,
    account_ref: String,
    purpose: String,
    principal: i64,
    rate_bp: i64,
    repayment: String,
    term_count: Option<i64>,
    frequency: Option<String>,
    first_due_date: Option<String>,
    taken_on: String,
    funding: String,
    received_method: Option<String>,
    processing_fee: i64,
    status: String,
    closed_on: Option<String>,
    closed_by_payment: Option<String>,
    notes: String,
}

const LOAN_COLS: &str = "id, number, kind, lender, lender_contact, account_ref, purpose, principal, rate_bp, repayment, term_count, frequency, first_due_date, taken_on, funding, received_method, processing_fee, status, closed_on, closed_by_payment, notes";

#[derive(Debug, Clone, sqlx::FromRow)]
struct ItemRec {
    id: String,
    seq: i64,
    due_date: String,
    principal: i64,
    interest: i64,
    paid_principal: i64,
    paid_interest: i64,
}

async fn load(conn: &mut SqliteConnection, lid: &str) -> CoreResult<LoanRec> {
    sqlx::query_as::<_, LoanRec>(&format!("SELECT {LOAN_COLS} FROM loans WHERE id = ?"))
        .bind(lid)
        .fetch_optional(&mut *conn)
        .await?
        .ok_or_else(|| CoreError::NotFound("loan".into()))
}

async fn items(conn: &mut SqliteConnection, lid: &str) -> CoreResult<Vec<ItemRec>> {
    Ok(sqlx::query_as::<_, ItemRec>(
        "SELECT s.id, s.seq, s.due_date, s.principal, s.interest,
                COALESCE((SELECT SUM(a.principal) FROM loan_allocations a WHERE a.schedule_id = s.id), 0) AS paid_principal,
                COALESCE((SELECT SUM(a.interest) FROM loan_allocations a WHERE a.schedule_id = s.id), 0) AS paid_interest
         FROM loan_schedule s WHERE s.loan_id = ? ORDER BY s.seq",
    )
    .bind(lid)
    .fetch_all(&mut *conn)
    .await?)
}

async fn paid_totals(conn: &mut SqliteConnection, lid: &str) -> CoreResult<(i64, i64)> {
    Ok(sqlx::query_as("SELECT COALESCE(SUM(principal_part), 0), COALESCE(SUM(interest_part), 0) FROM loan_payments WHERE loan_id = ?")
        .bind(lid)
        .fetch_one(&mut *conn)
        .await?)
}

// ------------------------------------------------------------------ repay / settle / reverse

#[derive(Debug, Clone, Deserialize)]
pub struct RepayIn {
    pub loan_id: String,
    /// Total paid. For an EMI loan it is applied to the oldest unpaid instalment first, interest before principal.
    pub amount: i64,
    /// Flexible loans only: how much of `amount` is interest (the rest reduces principal).
    #[serde(default)]
    pub interest: i64,
    pub method: String,
    pub paid_on: String,
    #[serde(default)]
    pub reference: String,
    #[serde(default)]
    pub note: String,
    pub client_key: String,
}

#[derive(Debug, Serialize)]
pub struct RepayResult {
    pub payment_id: String,
    pub receipt_no: String,
    pub principal: i64,
    pub interest: i64,
    pub outstanding: i64,
    pub closed: bool,
}

struct Pay<'a> {
    loan: &'a LoanRec,
    kind: &'a str,
    principal: i64,
    interest: i64,
    allocations: Vec<(String, i64, i64)>,
    method: &'a str,
    paid_on: &'a str,
    reference: &'a str,
    note: &'a str,
    client_key: &'a str,
    close: bool,
}

async fn record(
    conn: &mut SqliteConnection,
    p: &Principal,
    x: Pay<'_>,
) -> CoreResult<(String, String)> {
    sequence::ensure(conn, "loan_payment", "LPY-", 6).await?;
    let receipt = sequence::next(conn, "loan_payment").await?;
    let pid = Id::new().to_string();
    sqlx::query("INSERT INTO loan_payments (id, loan_id, receipt_no, kind, amount, principal_part, interest_part, method, paid_on, reference, note, client_key, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(&pid).bind(&x.loan.id).bind(&receipt).bind(x.kind).bind(x.principal + x.interest).bind(x.principal).bind(x.interest)
        .bind(x.method).bind(x.paid_on).bind(x.reference.trim()).bind(x.note.trim()).bind(x.client_key)
        .bind(p.user_id.to_string()).bind(time::now_utc_string())
        .execute(&mut *conn).await?;
    for (sid, pr, int) in &x.allocations {
        if *pr == 0 && *int == 0 {
            continue;
        }
        sqlx::query("INSERT INTO loan_allocations (id, payment_id, schedule_id, principal, interest) VALUES (?, ?, ?, ?, ?)")
            .bind(Id::new().to_string()).bind(&pid).bind(sid).bind(pr).bind(int)
            .execute(&mut *conn).await?;
    }
    if x.close {
        sqlx::query(
            "UPDATE loans SET status = 'closed', closed_on = ?, closed_by_payment = ? WHERE id = ?",
        )
        .bind(x.paid_on)
        .bind(&pid)
        .bind(&x.loan.id)
        .execute(&mut *conn)
        .await?;
    }
    post_payment(conn, &pid).await?;
    Ok((pid, receipt))
}

fn check_common(loan: &LoanRec, method: &str, paid_on: &str, key: &str) -> CoreResult<()> {
    if loan.status != "active" {
        return Err(CoreError::Conflict(format!(
            "{} is already closed",
            loan.number
        )));
    }
    if !PAY_METHODS.contains(&method) {
        return Err(CoreError::Validation(
            "choose how the payment was made".into(),
        ));
    }
    let d = date("payment date", paid_on)?;
    if d > time::today_dhaka() {
        return Err(CoreError::Validation(
            "the payment date cannot be in the future".into(),
        ));
    }
    if d < date("date taken", &loan.taken_on)? {
        return Err(CoreError::Validation(
            "the payment date is before the loan was taken".into(),
        ));
    }
    if key.is_empty() || key.len() > 64 {
        return Err(CoreError::Validation("missing submission key".into()));
    }
    Ok(())
}

async fn replay(conn: &mut SqliteConnection, key: &str) -> CoreResult<Option<RepayResult>> {
    let row: Option<(String, String, String, i64, i64)> = sqlx::query_as(
        "SELECT id, loan_id, receipt_no, principal_part, interest_part FROM loan_payments WHERE client_key = ?",
    )
    .bind(key)
    .fetch_optional(&mut *conn)
    .await?;
    let Some((pid, lid, receipt, principal, interest)) = row else {
        return Ok(None);
    };
    let loan = load(conn, &lid).await?;
    let (pp, _) = paid_totals(conn, &lid).await?;
    Ok(Some(RepayResult {
        payment_id: pid,
        receipt_no: receipt,
        principal,
        interest,
        outstanding: loan.principal - pp,
        closed: loan.status == "closed",
    }))
}

pub async fn repay(pool: &SqlitePool, p: &Principal, r: RepayIn) -> CoreResult<RepayResult> {
    p.require(perm::LOANS_REPAY)?;
    let key = r.client_key.trim().to_string();
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    if let Some(done) = replay(&mut tx, &key).await? {
        return Ok(done);
    }
    let loan = load(&mut tx, r.loan_id.trim()).await?;
    check_common(&loan, &r.method, &r.paid_on, &key)?;
    if r.amount <= 0 {
        return Err(CoreError::Validation("enter the amount paid".into()));
    }
    let (paid_principal, _) = paid_totals(&mut tx, &loan.id).await?;
    let outstanding = loan.principal - paid_principal;
    let (principal, interest, allocations, close) = if loan.repayment == "emi" {
        if r.interest != 0 {
            return Err(CoreError::Validation(
                "an EMI loan splits interest and principal by its schedule; do not enter interest separately".into(),
            ));
        }
        let rows = items(&mut tx, &loan.id).await?;
        let remaining: i64 = rows
            .iter()
            .map(|x| x.principal + x.interest - x.paid_principal - x.paid_interest)
            .sum();
        if r.amount > remaining {
            return Err(CoreError::Validation(format!(
                "this is more than everything still owed on the schedule ({}); to close the loan early use Settle",
                Money::from_paisa(remaining)
            )));
        }
        let mut left = r.amount;
        let mut alloc = vec![];
        let (mut tp, mut ti) = (0, 0);
        for x in &rows {
            if left == 0 {
                break;
            }
            let int = (x.interest - x.paid_interest).min(left).max(0);
            left -= int;
            let pr = (x.principal - x.paid_principal).min(left).max(0);
            left -= pr;
            tp += pr;
            ti += int;
            alloc.push((x.id.clone(), pr, int));
        }
        (tp, ti, alloc, r.amount == remaining)
    } else {
        if r.interest < 0 || r.interest > r.amount {
            return Err(CoreError::Validation(
                "interest must be between zero and the amount paid".into(),
            ));
        }
        let principal = r.amount - r.interest;
        if principal > outstanding {
            return Err(CoreError::Validation(format!(
                "the principal part ({}) is more than the outstanding balance ({})",
                Money::from_paisa(principal),
                Money::from_paisa(outstanding)
            )));
        }
        (principal, r.interest, vec![], principal == outstanding)
    };
    if r.method == "cash" {
        crate::cash::require_open_if_configured(&mut tx).await?;
    }
    let (pid, receipt) = record(
        &mut tx,
        p,
        Pay {
            loan: &loan,
            kind: "payment",
            principal,
            interest,
            allocations,
            method: &r.method,
            paid_on: r.paid_on.trim(),
            reference: &r.reference,
            note: &r.note,
            client_key: &key,
            close,
        },
    )
    .await?;
    audit::log(&mut tx, p, "loan.repaid", "loan", &loan.id, json!({"receipt": receipt, "principal": principal, "interest": interest, "method": r.method})).await?;
    tx.commit().await?;
    Ok(RepayResult {
        payment_id: pid,
        receipt_no: receipt,
        principal,
        interest,
        outstanding: outstanding - principal,
        closed: close,
    })
}

#[derive(Debug, Serialize)]
pub struct SettleQuote {
    pub principal_outstanding: i64,
    /// Interest of instalments already due (on or before the settlement date) and still unpaid.
    pub interest_due: i64,
    /// Interest of instalments not yet due: not payable on early settlement.
    pub interest_waived: i64,
    pub total: i64,
}

async fn quote_on(
    conn: &mut SqliteConnection,
    loan: &LoanRec,
    on: &str,
) -> CoreResult<(SettleQuote, Vec<(String, i64, i64)>)> {
    if loan.repayment != "emi" {
        let (pp, _) = paid_totals(conn, &loan.id).await?;
        let o = loan.principal - pp;
        return Ok((
            SettleQuote {
                principal_outstanding: o,
                interest_due: 0,
                interest_waived: 0,
                total: o,
            },
            vec![],
        ));
    }
    let rows = items(conn, &loan.id).await?;
    let (mut po, mut idue, mut iw) = (0, 0, 0);
    let mut alloc = vec![];
    for x in rows {
        let pr = x.principal - x.paid_principal;
        let int = x.interest - x.paid_interest;
        po += pr;
        if x.due_date.as_str() <= on {
            idue += int;
            alloc.push((x.id, pr, int));
        } else {
            iw += int;
            alloc.push((x.id, pr, 0));
        }
    }
    Ok((
        SettleQuote {
            principal_outstanding: po,
            interest_due: idue,
            interest_waived: iw,
            total: po + idue,
        },
        alloc,
    ))
}

pub async fn settle_quote(
    pool: &SqlitePool,
    p: &Principal,
    loan_id: Id,
) -> CoreResult<SettleQuote> {
    p.require(perm::LOANS_VIEW)?;
    let mut conn = pool.acquire().await?;
    let loan = load(&mut conn, &loan_id.to_string()).await?;
    if loan.status != "active" {
        return Err(CoreError::Conflict(format!(
            "{} is already closed",
            loan.number
        )));
    }
    Ok(quote_on(&mut conn, &loan, &time::today_dhaka().to_string())
        .await?
        .0)
}

#[derive(Debug, Clone, Deserialize)]
pub struct SettleIn {
    pub loan_id: String,
    pub method: String,
    pub paid_on: String,
    #[serde(default)]
    pub reference: String,
    pub note: String,
    pub client_key: String,
}

/// Pays off the whole loan: all remaining principal plus interest already due; interest not yet due is waived.
pub async fn settle(pool: &SqlitePool, p: &Principal, s: SettleIn) -> CoreResult<RepayResult> {
    p.require(perm::LOANS_SETTLE)?;
    let key = s.client_key.trim().to_string();
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    if let Some(done) = replay(&mut tx, &key).await? {
        return Ok(done);
    }
    let loan = load(&mut tx, s.loan_id.trim()).await?;
    check_common(&loan, &s.method, &s.paid_on, &key)?;
    if s.note.trim().is_empty() {
        return Err(CoreError::Validation(
            "record the lender's settlement letter or reason in the note".into(),
        ));
    }
    let (q, alloc) = quote_on(&mut tx, &loan, s.paid_on.trim()).await?;
    if q.total <= 0 {
        return Err(CoreError::Conflict(
            "nothing is outstanding on this loan".into(),
        ));
    }
    if s.method == "cash" {
        crate::cash::require_open_if_configured(&mut tx).await?;
    }
    let (pid, receipt) = record(
        &mut tx,
        p,
        Pay {
            loan: &loan,
            kind: "settlement",
            principal: q.principal_outstanding,
            interest: q.interest_due,
            allocations: alloc,
            method: &s.method,
            paid_on: s.paid_on.trim(),
            reference: &s.reference,
            note: &s.note,
            client_key: &key,
            close: true,
        },
    )
    .await?;
    audit::record(&mut tx, audit::AuditEntry { actor_id: Some(p.user_id), action: "loan.settled", entity_type: "loan", entity_id: Some(&loan.id), detail: Some(json!({"receipt": receipt, "principal": q.principal_outstanding, "interest": q.interest_due, "interest_waived": q.interest_waived})), reason: Some(s.note.trim()) }).await?;
    tx.commit().await?;
    Ok(RepayResult {
        payment_id: pid,
        receipt_no: receipt,
        principal: q.principal_outstanding,
        interest: q.interest_due,
        outstanding: 0,
        closed: true,
    })
}

/// Reverses a repayment exactly (payment, allocations and journal). A closed loan reopens.
pub async fn reverse_payment(
    pool: &SqlitePool,
    p: &Principal,
    payment_id: Id,
    reason: &str,
) -> CoreResult<String> {
    p.require(perm::LOANS_REVERSE)?;
    if reason.trim().is_empty() {
        return Err(CoreError::Validation(
            "a reason is required to reverse a payment".into(),
        ));
    }
    let pid = payment_id.to_string();
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    type R = (String, String, String, i64, i64, String, Option<String>);
    let (lid, kind, receipt, principal, interest, method, reverses): R = sqlx::query_as(
        "SELECT loan_id, kind, receipt_no, principal_part, interest_part, method, reverses_id FROM loan_payments WHERE id = ?",
    )
    .bind(&pid)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| CoreError::NotFound("payment".into()))?;
    if reverses.is_some() {
        return Err(CoreError::Conflict(
            "a reversal cannot itself be reversed".into(),
        ));
    }
    let already: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM loan_payments WHERE reverses_id = ?")
            .bind(&pid)
            .fetch_one(&mut *tx)
            .await?;
    if already > 0 {
        return Err(CoreError::Conflict(format!(
            "{receipt} is already reversed"
        )));
    }
    let loan = load(&mut tx, &lid).await?;
    if method == "cash" {
        crate::cash::require_open_if_configured(&mut tx).await?;
    }
    sequence::ensure(&mut tx, "loan_payment", "LPY-", 6).await?;
    let rno = sequence::next(&mut tx, "loan_payment").await?;
    let rid = Id::new().to_string();
    let today = time::today_dhaka().to_string();
    sqlx::query("INSERT INTO loan_payments (id, loan_id, receipt_no, kind, amount, principal_part, interest_part, method, paid_on, reference, note, reverses_id, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?)")
        .bind(&rid).bind(&lid).bind(&rno).bind(&kind).bind(-(principal + interest)).bind(-principal).bind(-interest)
        .bind(&method).bind(&today).bind(reason.trim()).bind(&pid).bind(p.user_id.to_string()).bind(time::now_utc_string())
        .execute(&mut *tx).await?;
    let allocs: Vec<(String, i64, i64)> = sqlx::query_as(
        "SELECT schedule_id, principal, interest FROM loan_allocations WHERE payment_id = ?",
    )
    .bind(&pid)
    .fetch_all(&mut *tx)
    .await?;
    for (sid, pr, int) in allocs {
        sqlx::query("INSERT INTO loan_allocations (id, payment_id, schedule_id, principal, interest) VALUES (?, ?, ?, ?, ?)")
            .bind(Id::new().to_string()).bind(&rid).bind(sid).bind(-pr).bind(-int)
            .execute(&mut *tx).await?;
    }
    if loan.status == "closed" {
        sqlx::query("UPDATE loans SET status = 'active', closed_on = NULL, closed_by_payment = NULL WHERE id = ?")
            .bind(&lid)
            .execute(&mut *tx)
            .await?;
    }
    post_payment(&mut tx, &rid).await?;
    audit::record(
        &mut tx,
        audit::AuditEntry {
            actor_id: Some(p.user_id),
            action: "loan.payment_reversed",
            entity_type: "loan",
            entity_id: Some(&lid),
            detail: Some(
                json!({"receipt": receipt, "reversal": rno, "amount": principal + interest}),
            ),
            reason: Some(reason.trim()),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(rno)
}

// ------------------------------------------------------------------ queries

#[derive(Debug, Serialize, Clone)]
pub struct LoanRow {
    pub id: String,
    pub number: String,
    pub kind: String,
    pub lender: String,
    pub purpose: String,
    pub principal: i64,
    pub rate_bp: i64,
    pub repayment: String,
    pub term_count: Option<i64>,
    pub frequency: Option<String>,
    pub taken_on: String,
    pub status: String,
    pub principal_paid: i64,
    pub interest_paid: i64,
    pub outstanding: i64,
    pub installment: i64,
    pub next_due_date: Option<String>,
    pub next_due_amount: i64,
    pub overdue_amount: i64,
    pub overdue_count: i64,
    pub paid_installments: i64,
}

#[derive(Debug, Serialize)]
pub struct LoanItem {
    pub id: String,
    pub seq: i64,
    pub due_date: String,
    pub principal: i64,
    pub interest: i64,
    pub paid_principal: i64,
    pub paid_interest: i64,
    pub remaining: i64,
    /// paid | partial | pending | overdue | waived
    pub status: String,
    pub days_overdue: i64,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct LoanPaymentRow {
    pub id: String,
    pub receipt_no: String,
    pub kind: String,
    pub amount: i64,
    pub principal_part: i64,
    pub interest_part: i64,
    pub method: String,
    pub paid_on: String,
    pub reference: String,
    pub note: String,
    pub reverses_id: Option<String>,
    pub reversed: bool,
}

#[derive(Debug, Serialize)]
pub struct LoanDetail {
    pub loan: LoanRow,
    pub lender_contact: String,
    pub account_ref: String,
    pub notes: String,
    pub funding: String,
    pub received_method: Option<String>,
    pub processing_fee: i64,
    pub first_due_date: Option<String>,
    pub closed_on: Option<String>,
    pub total_interest_scheduled: i64,
    pub items: Vec<LoanItem>,
    pub payments: Vec<LoanPaymentRow>,
}

fn item_view(x: &ItemRec, closed: bool, today: NaiveDate) -> LoanItem {
    let remaining = x.principal + x.interest - x.paid_principal - x.paid_interest;
    let due = NaiveDate::parse_from_str(&x.due_date, "%Y-%m-%d").unwrap_or(today);
    let overdue = !closed && remaining > 0 && due < today;
    let status = if remaining <= 0 {
        "paid"
    } else if closed {
        "waived"
    } else if overdue {
        "overdue"
    } else if x.paid_principal + x.paid_interest > 0 {
        "partial"
    } else {
        "pending"
    };
    LoanItem {
        id: x.id.clone(),
        seq: x.seq,
        due_date: x.due_date.clone(),
        principal: x.principal,
        interest: x.interest,
        paid_principal: x.paid_principal,
        paid_interest: x.paid_interest,
        remaining: remaining.max(0),
        status: status.into(),
        days_overdue: if overdue { (today - due).num_days() } else { 0 },
    }
}

async fn view(conn: &mut SqliteConnection, l: &LoanRec) -> CoreResult<(LoanRow, Vec<LoanItem>)> {
    let (pp, ip) = paid_totals(conn, &l.id).await?;
    let today = time::today_dhaka();
    let closed = l.status == "closed";
    let its: Vec<LoanItem> = items(conn, &l.id)
        .await?
        .iter()
        .map(|x| item_view(x, closed, today))
        .collect();
    let next = its.iter().find(|x| x.remaining > 0 && !closed);
    let row = LoanRow {
        id: l.id.clone(),
        number: l.number.clone(),
        kind: l.kind.clone(),
        lender: l.lender.clone(),
        purpose: l.purpose.clone(),
        principal: l.principal,
        rate_bp: l.rate_bp,
        repayment: l.repayment.clone(),
        term_count: l.term_count,
        frequency: l.frequency.clone(),
        taken_on: l.taken_on.clone(),
        status: l.status.clone(),
        principal_paid: pp,
        interest_paid: ip,
        outstanding: l.principal - pp,
        installment: its.first().map(|x| x.principal + x.interest).unwrap_or(0),
        next_due_date: next.map(|x| x.due_date.clone()),
        next_due_amount: next.map(|x| x.remaining).unwrap_or(0),
        overdue_amount: its
            .iter()
            .filter(|x| x.status == "overdue")
            .map(|x| x.remaining)
            .sum(),
        overdue_count: its.iter().filter(|x| x.status == "overdue").count() as i64,
        paid_installments: its.iter().filter(|x| x.status == "paid").count() as i64,
    };
    Ok((row, its))
}

#[derive(Debug, Default, Deserialize)]
pub struct LoanFilter {
    pub kind: Option<String>,
    pub status: Option<String>,
    pub search: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct LoanPage {
    pub rows: Vec<LoanRow>,
    pub borrowed_total: i64,
    pub outstanding_total: i64,
    pub overdue_total: i64,
    pub interest_paid_total: i64,
    pub due_next_30_days: i64,
}

pub async fn list_loans(pool: &SqlitePool, p: &Principal, f: LoanFilter) -> CoreResult<LoanPage> {
    p.require(perm::LOANS_VIEW)?;
    let like = f.search.as_deref().map(crate::catalogue::like_pattern);
    let mut conn = pool.acquire().await?;
    let recs: Vec<LoanRec> = sqlx::query_as(&format!(
        "SELECT {LOAN_COLS} FROM loans WHERE (?1 IS NULL OR kind = ?1) AND (?2 IS NULL OR status = ?2)
         AND (?3 IS NULL OR number LIKE ?3 OR lender LIKE ?3 OR purpose LIKE ?3 OR account_ref LIKE ?3)
         ORDER BY status, taken_on DESC, number DESC"
    ))
    .bind(&f.kind)
    .bind(&f.status)
    .bind(&like)
    .fetch_all(&mut *conn)
    .await?;
    let horizon = (time::today_dhaka() + Duration::days(30)).to_string();
    let mut page = LoanPage {
        rows: vec![],
        borrowed_total: 0,
        outstanding_total: 0,
        overdue_total: 0,
        interest_paid_total: 0,
        due_next_30_days: 0,
    };
    for r in &recs {
        let (row, its) = view(&mut conn, r).await?;
        page.borrowed_total += row.principal;
        page.outstanding_total += row.outstanding;
        page.overdue_total += row.overdue_amount;
        page.interest_paid_total += row.interest_paid;
        if row.status == "active" {
            page.due_next_30_days += its
                .iter()
                .filter(|x| x.remaining > 0 && x.due_date <= horizon)
                .map(|x| x.remaining)
                .sum::<i64>();
        }
        page.rows.push(row);
    }
    Ok(page)
}

pub async fn get_loan(pool: &SqlitePool, p: &Principal, id: Id) -> CoreResult<LoanDetail> {
    p.require(perm::LOANS_VIEW)?;
    let mut conn = pool.acquire().await?;
    let l = load(&mut conn, &id.to_string()).await?;
    let (row, its) = view(&mut conn, &l).await?;
    let payments: Vec<LoanPaymentRow> = sqlx::query_as(
        "SELECT p.id, p.receipt_no, p.kind, p.amount, p.principal_part, p.interest_part, p.method, p.paid_on, p.reference, p.note, p.reverses_id,
                EXISTS (SELECT 1 FROM loan_payments r WHERE r.reverses_id = p.id) AS reversed
         FROM loan_payments p WHERE p.loan_id = ? ORDER BY p.created_at, p.receipt_no",
    )
    .bind(&l.id)
    .fetch_all(&mut *conn)
    .await?;
    let _ = (&l.closed_by_payment, &l.term_count);
    Ok(LoanDetail {
        loan: row,
        lender_contact: l.lender_contact,
        account_ref: l.account_ref,
        notes: l.notes,
        funding: l.funding,
        received_method: l.received_method,
        processing_fee: l.processing_fee,
        first_due_date: l.first_due_date,
        closed_on: l.closed_on,
        total_interest_scheduled: its.iter().map(|x| x.interest).sum(),
        items: its,
        payments,
    })
}

// ------------------------------------------------------------------ reconciliation helpers

/// Principal still owed on all loans of a kind (what accounts 2400 / 2410 must show).
pub async fn outstanding_principal(pool: &SqlitePool, kind: &str) -> CoreResult<i64> {
    Ok(sqlx::query_scalar(
        "SELECT COALESCE((SELECT SUM(principal) FROM loans WHERE kind = ?1), 0)
              - COALESCE((SELECT SUM(p.principal_part) FROM loan_payments p JOIN loans l ON l.id = p.loan_id WHERE l.kind = ?1), 0)",
    )
    .bind(kind)
    .fetch_one(pool)
    .await?)
}

/// EMI loans whose schedule principal does not add up to the amount borrowed: (number, expected, actual).
pub async fn schedule_mismatches(pool: &SqlitePool) -> CoreResult<Vec<(String, i64, i64)>> {
    Ok(sqlx::query_as(
        "SELECT l.number, l.principal, COALESCE((SELECT SUM(s.principal) FROM loan_schedule s WHERE s.loan_id = l.id), 0) AS s
         FROM loans l WHERE l.repayment = 'emi' AND l.principal <> COALESCE((SELECT SUM(s.principal) FROM loan_schedule s WHERE s.loan_id = l.id), 0)",
    )
    .fetch_all(pool)
    .await?)
}

/// Cash movements of loans between two timestamps (for the daily cash session): (received, paid out).
pub(crate) async fn cash_between(
    conn: &mut SqliteConnection,
    from: &str,
    to: &str,
) -> CoreResult<(i64, i64)> {
    Ok(sqlx::query_as(
        "SELECT COALESCE((SELECT SUM(principal - processing_fee) FROM loans WHERE received_method = 'cash' AND created_at >= ?1 AND created_at <= ?2), 0),
                COALESCE((SELECT SUM(amount) FROM loan_payments WHERE method = 'cash' AND created_at >= ?1 AND created_at <= ?2), 0)",
    )
    .bind(from)
    .bind(to)
    .fetch_one(&mut *conn)
    .await?)
}
