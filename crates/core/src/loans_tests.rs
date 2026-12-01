//! Loans module: schedule maths, posting, repayment allocation, settlement, reversal, permissions.

use crate::accounting::code;
use crate::loans::{self, LoanFilter, LoanIn, RepayIn, SettleIn};
use crate::p5_tests::*;
use crate::reports::{self, Params};
use crate::{cash, settings, time, CoreError, Id};
use chrono::{Duration, NaiveDate};
use std::collections::HashMap;

fn d(n: i64) -> String {
    (time::today_dhaka() + Duration::days(n)).to_string()
}

fn bank(principal: i64, rate_bp: i64, n: i64, taken: i64, first_due: i64, key: &str) -> LoanIn {
    LoanIn {
        kind: "bank".into(),
        lender: "Sonali Bank PLC".into(),
        lender_contact: "Zindabazar branch".into(),
        account_ref: "WC-2291".into(),
        purpose: "Working capital".into(),
        principal,
        rate_bp,
        repayment: "emi".into(),
        term_count: Some(n),
        frequency: Some("monthly".into()),
        first_due_date: Some(d(first_due)),
        taken_on: d(taken),
        funding: "received".into(),
        received_method: Some("bank".into()),
        processing_fee: 0,
        notes: "".into(),
        client_key: key.into(),
    }
}

fn personal(principal: i64, key: &str) -> LoanIn {
    LoanIn {
        kind: "personal".into(),
        lender: "Mr. Habib".into(),
        lender_contact: "".into(),
        account_ref: "".into(),
        purpose: "Stock".into(),
        principal,
        rate_bp: 0,
        repayment: "flexible".into(),
        term_count: None,
        frequency: None,
        first_due_date: None,
        taken_on: d(-10),
        funding: "received".into(),
        received_method: Some("cash".into()),
        processing_fee: 0,
        notes: "".into(),
        client_key: key.into(),
    }
}

fn pay(loan: Id, amount: i64, interest: i64, method: &str, key: &str) -> RepayIn {
    RepayIn {
        loan_id: loan.to_string(),
        amount,
        interest,
        method: method.into(),
        paid_on: d(0),
        reference: "".into(),
        note: "".into(),
        client_key: key.into(),
    }
}

#[test]
fn emi_schedule_is_exact_and_matches_the_textbook_formula() {
    // 50 lakh at 11% over 24 months
    let p = 500_000_000;
    let emi = loans::emi_amount(p, 1100, "monthly", 24);
    let r: f64 = 0.11 / 12.0;
    let textbook = p as f64 * r * (1.0 + r).powi(24) / ((1.0 + r).powi(24) - 1.0);
    assert!(
        (emi as f64 - textbook).abs() <= 2.0,
        "emi {emi} vs {textbook}"
    );
    let first = NaiveDate::from_ymd_opt(2026, 1, 31).unwrap();
    let rows = loans::build_schedule(p, 1100, "monthly", 24, first).unwrap();
    assert_eq!(rows.len(), 24);
    assert_eq!(
        rows.iter().map(|x| x.principal).sum::<i64>(),
        p,
        "principal adds up to the paisa"
    );
    assert!(
        rows[..23].iter().all(|x| x.principal + x.interest == emi),
        "every instalment but the last is the EMI"
    );
    let last = rows.last().unwrap();
    assert!(
        (last.principal + last.interest - emi).abs() <= 24,
        "last instalment absorbs only rounding"
    );
    assert_eq!(
        (rows[1].due_date.as_str(), rows[12].due_date.as_str()),
        ("2026-02-28", "2027-01-31"),
        "month-end dates clamp without drift"
    );
    assert!(
        rows.windows(2).all(|w| w[1].interest <= w[0].interest),
        "reducing balance: interest falls"
    );
    // zero interest splits evenly, remainder on the last
    let z = loans::build_schedule(100_000, 0, "monthly", 3, first).unwrap();
    assert_eq!(
        z.iter()
            .map(|x| (x.principal, x.interest))
            .collect::<Vec<_>>(),
        vec![(33_334, 0), (33_334, 0), (33_332, 0)]
    );
    // weekly
    let w = loans::build_schedule(1_000_000, 1200, "weekly", 10, first).unwrap();
    assert_eq!(w[1].due_date, "2026-02-07");
    assert_eq!(w.iter().map(|x| x.principal).sum::<i64>(), 1_000_000);
    // one instalment
    let one = loans::build_schedule(1_000_000, 1200, "monthly", 1, first).unwrap();
    assert_eq!((one[0].principal, one[0].interest), (1_000_000, 10_000));
}

#[tokio::test]
async fn a_bank_loan_posts_to_the_books_and_its_schedule_is_stored() {
    let e = env().await;
    let mut l = bank(500_000_000, 1100, 24, -1, 30, "k1");
    l.processing_fee = 2_500_000;
    let pv = loans::preview(&e.owner, &l).unwrap();
    let id = loans::create_loan(&e.pool, &e.owner, l.clone())
        .await
        .unwrap();
    assert_eq!(
        loans::create_loan(&e.pool, &e.owner, l).await.unwrap(),
        id,
        "duplicate submit"
    );
    assert_eq!(bal(&e, code::BANK).await, 500_000_000 - 2_500_000);
    assert_eq!(bal(&e, code::BANK_LOANS).await, 500_000_000);
    assert_eq!(bal(&e, code::LOAN_FEES).await, 2_500_000);
    let dl = loans::get_loan(&e.pool, &e.owner, id).await.unwrap();
    assert_eq!(dl.items.len(), 24);
    assert_eq!(dl.loan.installment, pv.installment);
    assert_eq!(dl.total_interest_scheduled, pv.total_interest);
    assert_eq!(
        (
            dl.loan.outstanding,
            dl.loan.next_due_date.clone(),
            dl.loan.status.as_str()
        ),
        (500_000_000, Some(d(30)), "active")
    );
    assert!(dl.items.iter().all(|x| x.status == "pending"));
    assert!(dl.loan.number.starts_with("LN-"));
    assert_eq!(audit_count(&e.pool, "loan.created").await, 1);
    // terms and schedule are locked
    assert!(sqlx::query("UPDATE loans SET principal = 1")
        .execute(&e.pool)
        .await
        .is_err());
    assert!(sqlx::query("UPDATE loan_schedule SET principal = 1")
        .execute(&e.pool)
        .await
        .is_err());
    assert!(sqlx::query("DELETE FROM loans")
        .execute(&e.pool)
        .await
        .is_err());
    assert_books(&e).await;
}

#[tokio::test]
async fn repayments_go_interest_first_oldest_first_and_cannot_exceed_the_schedule() {
    let e = env().await;
    let id = loans::create_loan(&e.pool, &e.owner, bank(12_000_000, 1200, 12, -50, -20, "k"))
        .await
        .unwrap();
    let dl = loans::get_loan(&e.pool, &e.owner, id).await.unwrap();
    let r1 = &dl.items[0];
    assert_eq!(r1.interest, 120_000, "1% a month on 1,20,000");
    assert_eq!(
        (
            dl.items[0].status.as_str(),
            dl.loan.overdue_amount,
            dl.loan.overdue_count
        ),
        ("overdue", r1.principal + r1.interest, 1)
    );
    // a part payment smaller than the interest pays interest only
    let a = loans::repay(&e.pool, &e.owner, pay(id, 50_000, 0, "bank", "p1"))
        .await
        .unwrap();
    assert_eq!((a.principal, a.interest), (0, 50_000));
    // the rest of instalment 1 plus some of instalment 2
    let emi = r1.principal + r1.interest;
    let b = loans::repay(
        &e.pool,
        &e.owner,
        pay(id, emi - 50_000 + 200_000, 0, "bank", "p2"),
    )
    .await
    .unwrap();
    let i2 = dl.items[1].interest;
    assert_eq!(
        (b.interest, b.principal),
        (70_000 + i2, r1.principal + 200_000 - i2)
    );
    let dl = loans::get_loan(&e.pool, &e.owner, id).await.unwrap();
    assert_eq!(
        (dl.items[0].status.as_str(), dl.items[1].status.as_str()),
        ("paid", "partial")
    );
    assert_eq!(dl.loan.overdue_amount, 0);
    assert_eq!(bal(&e, code::LOAN_INTEREST).await, 120_000 + i2);
    assert_eq!(bal(&e, code::BANK_LOANS).await, dl.loan.outstanding);
    // interest cannot be entered by hand on an EMI loan; overpaying is refused
    assert!(
        loans::repay(&e.pool, &e.owner, pay(id, 1_000, 10, "bank", "x"))
            .await
            .is_err()
    );
    let left: i64 = dl.items.iter().map(|x| x.remaining).sum();
    let over = loans::repay(&e.pool, &e.owner, pay(id, left + 1, 0, "bank", "x2")).await;
    assert!(matches!(over, Err(CoreError::Validation(m)) if m.contains("Settle")));
    // paying exactly everything left closes the loan
    let c = loans::repay(&e.pool, &e.owner, pay(id, left, 0, "bank", "p3"))
        .await
        .unwrap();
    assert!(c.closed && c.outstanding == 0);
    assert!(matches!(
        loans::repay(&e.pool, &e.owner, pay(id, 1, 0, "bank", "p4")).await,
        Err(CoreError::Conflict(_))
    ));
    let total_interest: i64 = loans::get_loan(&e.pool, &e.owner, id)
        .await
        .unwrap()
        .items
        .iter()
        .map(|x| x.interest)
        .sum();
    assert_eq!(
        bal(&e, code::LOAN_INTEREST).await,
        total_interest,
        "all scheduled interest paid, nothing more"
    );
    assert_eq!(bal(&e, code::BANK_LOANS).await, 0);
    assert_books(&e).await;
}

#[tokio::test]
async fn early_settlement_waives_interest_not_yet_due_and_reversal_reopens() {
    let e = env().await;
    let id = loans::create_loan(&e.pool, &e.owner, bank(12_000_000, 1200, 12, -70, -40, "k"))
        .await
        .unwrap();
    let dl = loans::get_loan(&e.pool, &e.owner, id).await.unwrap();
    let q = loans::settle_quote(&e.pool, &e.owner, id).await.unwrap();
    assert_eq!(q.principal_outstanding, 12_000_000);
    assert_eq!(
        q.interest_due,
        dl.items[0].interest
            + if dl.items[1].due_date <= d(0) {
                dl.items[1].interest
            } else {
                0
            }
    );
    assert_eq!(
        q.interest_due + q.interest_waived,
        dl.total_interest_scheduled
    );
    let s = |key: &str, note: &str| SettleIn {
        loan_id: id.to_string(),
        method: "bank".into(),
        paid_on: d(0),
        reference: "".into(),
        note: note.into(),
        client_key: key.into(),
    };
    assert!(
        loans::settle(&e.pool, &e.owner, s("s0", " "))
            .await
            .is_err(),
        "settlement needs a note"
    );
    let mgr = user(&e, "mgr", "Manager").await;
    assert!(
        forbidden(loans::settle(&e.pool, &mgr, s("s1", "Bank letter 12/2026")).await),
        "managers may repay but not settle"
    );
    let r = loans::settle(&e.pool, &e.owner, s("s2", "Bank letter 12/2026"))
        .await
        .unwrap();
    assert!(r.closed && r.principal == 12_000_000 && r.interest == q.interest_due);
    let dl = loans::get_loan(&e.pool, &e.owner, id).await.unwrap();
    assert_eq!(dl.loan.status, "closed");
    assert!(dl
        .items
        .iter()
        .filter(|x| x.due_date > d(0))
        .all(|x| x.status == "waived"));
    assert_eq!(
        (
            bal(&e, code::BANK_LOANS).await,
            bal(&e, code::LOAN_INTEREST).await
        ),
        (0, q.interest_due)
    );
    assert_books(&e).await;
    // reversing the settlement puts everything back
    let pid = Id::parse(&r.payment_id).unwrap();
    assert!(loans::reverse_payment(&e.pool, &e.owner, pid, " ")
        .await
        .is_err());
    loans::reverse_payment(&e.pool, &e.owner, pid, "Cheque bounced")
        .await
        .unwrap();
    assert!(matches!(
        loans::reverse_payment(&e.pool, &e.owner, pid, "again").await,
        Err(CoreError::Conflict(_))
    ));
    let dl = loans::get_loan(&e.pool, &e.owner, id).await.unwrap();
    assert_eq!(
        (dl.loan.status.as_str(), dl.loan.outstanding),
        ("active", 12_000_000)
    );
    assert_eq!(dl.items[0].status, "overdue");
    assert!(
        dl.payments.iter().any(|p| p.reversed)
            && dl.payments.iter().any(|p| p.reverses_id.is_some())
    );
    assert_eq!(
        (
            bal(&e, code::BANK_LOANS).await,
            bal(&e, code::LOAN_INTEREST).await
        ),
        (12_000_000, 0)
    );
    let rev = dl
        .payments
        .iter()
        .find(|p| p.reverses_id.is_some())
        .unwrap();
    assert!(matches!(
        loans::reverse_payment(&e.pool, &e.owner, Id::parse(&rev.id).unwrap(), "x").await,
        Err(CoreError::Conflict(_))
    ));
    assert_eq!(audit_count(&e.pool, "loan.settled").await, 1);
    assert_eq!(audit_count(&e.pool, "loan.payment_reversed").await, 1);
    assert_books(&e).await;
}

#[tokio::test]
async fn personal_loans_take_flexible_payments_and_opening_loans_hit_equity() {
    let e = env().await;
    let id = loans::create_loan(&e.pool, &e.owner, personal(50_000_000, "pl"))
        .await
        .unwrap();
    assert_eq!(
        (
            bal(&e, code::CASH).await,
            bal(&e, code::PERSONAL_LOANS).await
        ),
        (50_000_000, 50_000_000)
    );
    let a = loans::repay(
        &e.pool,
        &e.owner,
        pay(id, 10_500_000, 500_000, "cash", "r1"),
    )
    .await
    .unwrap();
    assert_eq!(
        (a.principal, a.interest, a.outstanding),
        (10_000_000, 500_000, 40_000_000)
    );
    assert!(
        loans::repay(&e.pool, &e.owner, pay(id, 100, 101, "cash", "r2"))
            .await
            .is_err(),
        "interest above the amount"
    );
    assert!(
        loans::repay(&e.pool, &e.owner, pay(id, 40_000_001, 0, "cash", "r3"))
            .await
            .is_err(),
        "principal above the balance"
    );
    let full = loans::repay(&e.pool, &e.owner, pay(id, 40_000_000, 0, "bank", "r4"))
        .await
        .unwrap();
    assert!(full.closed);
    assert_eq!(bal(&e, code::LOAN_INTEREST).await, 500_000);
    loans::reverse_payment(
        &e.pool,
        &e.owner,
        Id::parse(&full.payment_id).unwrap(),
        "Entered on the wrong day",
    )
    .await
    .unwrap();
    assert_eq!(
        loans::get_loan(&e.pool, &e.owner, id)
            .await
            .unwrap()
            .loan
            .status,
        "active"
    );
    // a loan that existed before Singer Pro
    let equity_before = bal(&e, code::OPENING_EQUITY).await;
    let mut op = personal(20_000_000, "op");
    op.funding = "opening".into();
    op.received_method = None;
    loans::create_loan(&e.pool, &e.owner, op).await.unwrap();
    assert_eq!(
        bal(&e, code::OPENING_EQUITY).await,
        equity_before - 20_000_000,
        "a liability that already existed reduces opening equity"
    );
    assert_eq!(bal(&e, code::PERSONAL_LOANS).await, 40_000_000 + 20_000_000);
    let page = loans::list_loans(&e.pool, &e.owner, LoanFilter::default())
        .await
        .unwrap();
    assert_eq!(
        (
            page.rows.len(),
            page.outstanding_total,
            page.interest_paid_total
        ),
        (2, 60_000_000, 500_000)
    );
    let only = loans::list_loans(
        &e.pool,
        &e.owner,
        LoanFilter {
            search: Some("habib".into()),
            kind: Some("personal".into()),
            status: Some("active".into()),
        },
    )
    .await
    .unwrap();
    assert_eq!(only.rows.len(), 2);
    assert_books(&e).await;
}

#[tokio::test]
async fn loan_input_is_validated() {
    let e = env().await;
    let ok = bank(1_000_000, 1100, 12, -1, 30, "v");
    type Mutate = Box<dyn Fn(&mut LoanIn)>;
    let bad: Vec<(&str, Mutate)> = vec![
        ("kind", Box::new(|l| l.kind = "friend".into())),
        ("lender", Box::new(|l| l.lender = " ".into())),
        ("zero", Box::new(|l| l.principal = 0)),
        ("rate", Box::new(|l| l.rate_bp = 10_001)),
        ("future", Box::new(|l| l.taken_on = d(1))),
        ("no account", Box::new(|l| l.received_method = None)),
        (
            "bad account",
            Box::new(|l| l.received_method = Some("cheque".into())),
        ),
        ("term", Box::new(|l| l.term_count = Some(0))),
        ("freq", Box::new(|l| l.frequency = Some("daily".into()))),
        ("first due", Box::new(|l| l.first_due_date = Some(d(-1)))),
        ("fee", Box::new(|l| l.processing_fee = 1_000_000)),
        ("key", Box::new(|l| l.client_key = "".into())),
        (
            "opening with account",
            Box::new(|l| l.funding = "opening".into()),
        ),
    ];
    for (what, f) in bad {
        let mut l = ok.clone();
        f(&mut l);
        assert!(
            loans::create_loan(&e.pool, &e.owner, l).await.is_err(),
            "{what} should be refused"
        );
    }
    let mut flex = personal(1_000, "f");
    flex.term_count = Some(3);
    assert!(
        loans::create_loan(&e.pool, &e.owner, flex).await.is_err(),
        "flexible loans have no schedule"
    );
    let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM loans")
        .fetch_one(&e.pool)
        .await
        .unwrap();
    assert_eq!(n, 0);
    let id = loans::create_loan(&e.pool, &e.owner, ok).await.unwrap();
    let mut early = pay(id, 100, 0, "bank", "e");
    early.paid_on = d(-5);
    assert!(
        loans::repay(&e.pool, &e.owner, early).await.is_err(),
        "payment before the loan was taken"
    );
    let mut future = pay(id, 100, 0, "bank", "f");
    future.paid_on = d(1);
    assert!(loans::repay(&e.pool, &e.owner, future).await.is_err());
    assert!(loans::repay(&e.pool, &e.owner, pay(id, 0, 0, "bank", "z"))
        .await
        .is_err());
    assert!(
        loans::repay(&e.pool, &e.owner, pay(id, 100, 0, "barter", "m"))
            .await
            .is_err()
    );
}

#[tokio::test]
async fn loan_permissions_cash_session_reports_and_dashboard() {
    let e = env().await;
    let cashier = user(&e, "cash", "Cashier").await;
    let acct = user(&e, "acct", "Accountant").await;
    let mgr = user(&e, "mgr", "Manager").await;
    assert!(forbidden(
        loans::list_loans(&e.pool, &cashier, LoanFilter::default()).await
    ));
    assert!(
        forbidden(loans::create_loan(&e.pool, &mgr, personal(1_000, "m")).await),
        "manager cannot take loans on the shop's behalf"
    );
    let id = loans::create_loan(&e.pool, &acct, personal(1_000_000, "a"))
        .await
        .unwrap();
    let r = loans::repay(&e.pool, &mgr, pay(id, 100_000, 0, "bank", "mr"))
        .await
        .unwrap();
    assert!(forbidden(
        loans::reverse_payment(&e.pool, &mgr, Id::parse(&r.payment_id).unwrap(), "x").await
    ));
    // cash loans move the drawer, and need a session when the shop requires one
    settings::update(
        &e.pool,
        &e.owner,
        HashMap::from([("cash.require_session".into(), "true".into())]),
    )
    .await
    .unwrap();
    assert!(matches!(
        loans::create_loan(&e.pool, &acct, personal(5_000, "c1")).await,
        Err(CoreError::Conflict(_))
    ));
    let sid = cash::open_session(&e.pool, &acct, 0, "").await.unwrap();
    loans::create_loan(&e.pool, &acct, personal(5_000_000, "c2"))
        .await
        .unwrap();
    let mut c = personal(2_000_000, "c3");
    c.processing_fee = 100_000;
    loans::create_loan(&e.pool, &acct, c).await.unwrap();
    let pid = loans::list_loans(&e.pool, &acct, LoanFilter::default())
        .await
        .unwrap()
        .rows
        .into_iter()
        .find(|x| x.principal == 5_000_000)
        .unwrap()
        .id;
    loans::repay(
        &e.pool,
        &acct,
        pay(Id::parse(&pid).unwrap(), 300_000, 0, "cash", "c4"),
    )
    .await
    .unwrap();
    let sum = cash::session_summary(&e.pool, &acct, sid).await.unwrap();
    assert_eq!(
        (sum.cash_loans_received, sum.cash_loan_payments),
        (5_000_000 + 1_900_000, 300_000)
    );
    assert_eq!(sum.expected_cash, 5_000_000 + 1_900_000 - 300_000);
    // the first loan (cash, before the session) is in the books but not in this session
    assert_eq!(bal(&e, code::CASH).await, 1_000_000 + 6_900_000 - 300_000);
    // reports and dashboard tie to the payable accounts
    let rep = reports::run(&e.pool, &e.owner, "loans_outstanding", Params::default())
        .await
        .unwrap();
    assert_eq!(
        rep.totals.as_ref().unwrap()[7].as_i64().unwrap(),
        bal(&e, code::PERSONAL_LOANS).await + bal(&e, code::BANK_LOANS).await
    );
    let pays = reports::run(
        &e.pool,
        &e.owner,
        "loan_repayments",
        Params {
            from: Some(d(-30)),
            to: Some(d(0)),
            as_of: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(pays.rows.len(), 2);
    let dash = reports::dashboard(&e.pool, &e.owner).await.unwrap();
    assert_eq!(
        dash.money.unwrap().loans_outstanding,
        bal(&e, code::PERSONAL_LOANS).await
    );
    assert!(forbidden(
        reports::run(&e.pool, &cashier, "loans_outstanding", Params::default()).await
    ));
    assert_books(&e).await;
}
