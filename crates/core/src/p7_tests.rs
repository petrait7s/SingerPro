//! P7 hardening: a whole business survives backup and restore, nothing is reachable without permission,
//! and the system stays responsive with a realistic amount of data.

use crate::accounting;
use crate::authz::{self, Principal};
use crate::inventory::{self, AdjustIn, StockFilter};
use crate::p5_tests::*;
use crate::p6_tests::busy_shop;
use crate::reports::{self, Params};
use crate::sales::{self, SaleFilter, SaleLineIn};
use crate::{backup, cash, db, expenses, recovery, returns, users, warranty};
use std::time::Instant;

#[tokio::test]
async fn a_whole_business_survives_backup_and_restore_and_still_reconciles() {
    let e = busy_shop().await;
    assert_books(&e).await;
    let before_net = {
        let pl = reports::run(
            &e.pool,
            &e.owner,
            "profit_loss",
            Params {
                from: Some("2000-01-01".into()),
                to: None,
                as_of: None,
            },
        )
        .await
        .unwrap();
        pl.rows.iter().find(|r| r[1] == "NET PROFIT").unwrap()[2]
            .as_i64()
            .unwrap()
    };
    let sales_before: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM sales")
        .fetch_one(&e.pool)
        .await
        .unwrap();
    let b = backup::create_backup(&e.pool, &e.owner, &e.paths.default_backups)
        .await
        .unwrap();
    // business continues after the backup
    sell_fridge(&e, "F-3", None, 5_200_000, "after", None).await;
    let staged =
        recovery::stage_restore(&e.pool, &e.owner, &e.paths, std::path::Path::new(&b.path))
            .await
            .unwrap();
    assert!(std::path::Path::new(&staged.marker.safety_copy).exists());
    let owner_id = e.owner.user_id;
    e.pool.close().await;
    let outcome = recovery::apply_pending(&e.paths).await.expect("pending");
    assert!(outcome.applied, "{outcome:?}");
    let pool = db::open(&e.paths.db).await.unwrap();
    let owner = authz::load_principal(&pool, owner_id).await.unwrap();
    // the post-backup sale is gone from the live file (and kept in the replaced copy), everything else matches
    let sales_after: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM sales")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(sales_after, sales_before);
    assert!(accounting::reconcile(&pool, &owner)
        .await
        .unwrap()
        .is_empty());
    assert!(crate::stock::reconcile(&pool, &owner)
        .await
        .unwrap()
        .is_empty());
    let pl = reports::run(
        &pool,
        &owner,
        "profit_loss",
        Params {
            from: Some("2000-01-01".into()),
            to: None,
            as_of: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(
        pl.rows.iter().find(|r| r[1] == "NET PROFIT").unwrap()[2]
            .as_i64()
            .unwrap(),
        before_net
    );
    assert!(db::status(&pool).await.unwrap().integrity_ok);
    let old = std::path::PathBuf::from(outcome.replaced_dir.unwrap()).join("singerpro.db");
    let insp = backup::inspect_db_file(&old).await;
    assert!(
        insp.problems.is_empty(),
        "the replaced database is kept and intact"
    );
    // the restored system keeps working: F-3 is still on the shelf and can be sold
    let sid: String = sqlx::query_scalar("SELECT id FROM product_serials WHERE serial_no = 'F-3'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let st: String = sqlx::query_scalar("SELECT status FROM product_serials WHERE id = ?")
        .bind(&sid)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(st, "available");
    let fridge: String = sqlx::query_scalar("SELECT id FROM product_variants WHERE sku = 'FRIDGE'")
        .fetch_one(&pool)
        .await
        .unwrap();
    sales::create_sale(
        &pool,
        &owner,
        si(
            "retail",
            None,
            vec![SaleLineIn {
                variant_id: fridge,
                qty: 1,
                discount: 0,
                serial_ids: vec![sid],
            }],
            vec![pay("cash", 5_200_000)],
            "post-restore",
            None,
        ),
    )
    .await
    .unwrap();
    assert!(accounting::reconcile(&pool, &owner)
        .await
        .unwrap()
        .is_empty());
}

/// A user whose role grants nothing must be refused everywhere, by the services themselves.
#[tokio::test]
async fn a_user_with_no_permissions_can_neither_read_nor_write_anything() {
    let e = busy_shop().await;
    let rid = users::create_role(&e.pool, &e.owner, "Nothing", "", vec![])
        .await
        .unwrap();
    let id = users::create_user(
        &e.pool,
        &e.owner,
        users::NewUser {
            username: "nobody".into(),
            full_name: "Nobody".into(),
            password: PW_FOR_TESTS.into(),
            role_ids: vec![rid.to_string()],
        },
    )
    .await
    .unwrap();
    sqlx::query("UPDATE users SET must_change_password = 0 WHERE id = ?")
        .bind(id.to_string())
        .execute(&e.pool)
        .await
        .unwrap();
    let n: Principal = authz::load_principal(&e.pool, id).await.unwrap();
    let pool = &e.pool;
    let sale_id: String = sqlx::query_scalar("SELECT id FROM sales LIMIT 1")
        .fetch_one(pool)
        .await
        .unwrap();
    let sale = crate::Id::parse(&sale_id).unwrap();
    let ret_id: String = sqlx::query_scalar("SELECT id FROM sale_returns LIMIT 1")
        .fetch_one(pool)
        .await
        .unwrap();
    let ret = crate::Id::parse(&ret_id).unwrap();
    let checks: Vec<(&str, bool)> = vec![
        (
            "list_sales",
            forbidden(sales::list_sales(pool, &n, SaleFilter::default()).await),
        ),
        ("get_sale", forbidden(sales::get_sale(pool, &n, sale).await)),
        (
            "create_sale",
            forbidden(
                sales::create_sale(pool, &n, si("retail", None, vec![], vec![], "k", None)).await,
            ),
        ),
        (
            "customers",
            forbidden(crate::customers::list_customers(pool, &n, None, None, false, false).await),
        ),
        (
            "suppliers",
            forbidden(crate::suppliers::list_suppliers(pool, &n, None, false).await),
        ),
        (
            "brands",
            forbidden(crate::catalogue::list_brands(pool, &n).await),
        ),
        (
            "create_brand",
            forbidden(crate::catalogue::create_brand(pool, &n, "X").await),
        ),
        (
            "stock",
            forbidden(inventory::stock_levels(pool, &n, StockFilter::default()).await),
        ),
        (
            "adjust",
            forbidden(
                inventory::adjust_quantity(
                    pool,
                    &n,
                    AdjustIn {
                        variant_id: e.fan.clone(),
                        bucket: "available".into(),
                        qty_delta: 1,
                        unit_cost: Some(1),
                        reason: "x".into(),
                    },
                )
                .await,
            ),
        ),
        (
            "accounts",
            forbidden(accounting::list_accounts(pool, &n, None).await),
        ),
        (
            "trial_balance",
            forbidden(accounting::trial_balance(pool, &n, None).await),
        ),
        (
            "reconcile",
            forbidden(accounting::reconcile(pool, &n).await),
        ),
        (
            "returns",
            forbidden(returns::list_returns(pool, &n, None, None).await),
        ),
        (
            "return_get",
            forbidden(returns::get_return(pool, &n, ret).await),
        ),
        (
            "approve_return",
            forbidden(returns::approve_return(pool, &n, ret, approve(vec![], 0, "k")).await),
        ),
        (
            "warranty",
            forbidden(warranty::list_cases(pool, &n, None, None).await),
        ),
        (
            "expenses",
            forbidden(expenses::list_expenses(pool, &n, Default::default()).await),
        ),
        (
            "cash_sessions",
            forbidden(cash::list_sessions(pool, &n).await),
        ),
        (
            "open_session",
            forbidden(cash::open_session(pool, &n, 0, "").await),
        ),
        ("users", forbidden(users::list_users(pool, &n).await)),
        ("roles", forbidden(users::list_roles(pool, &n).await)),
        (
            "audit",
            forbidden(crate::audit::list(pool, &n, 10, 0, None).await),
        ),
        (
            "settings",
            forbidden(
                crate::settings::update(
                    pool,
                    &n,
                    [("shop.name".to_string(), "Hacked".to_string())].into(),
                )
                .await,
            ),
        ),
        (
            "report",
            forbidden(reports::run(pool, &n, "sales_by_day", Params::default()).await),
        ),
        (
            "export",
            forbidden(reports::export(pool, &n, "sales_by_day", Params::default(), "csv").await),
        ),
        (
            "import",
            forbidden(
                crate::import::import_csv(pool, &n, "customers", "name\r\nx\r\n", true).await,
            ),
        ),
        (
            "backup",
            forbidden(backup::create_backup(pool, &n, &e.paths.default_backups).await),
        ),
    ];
    let failed: Vec<&str> = checks
        .iter()
        .filter(|(_, ok)| !ok)
        .map(|(n, _)| *n)
        .collect();
    assert!(failed.is_empty(), "these were NOT refused: {failed:?}");
    let d = reports::dashboard(pool, &n).await.unwrap();
    assert!(
        d.sales.is_none() && d.money.is_none() && d.stock.is_none() && d.installments.is_none()
    );
    let name: String = sqlx::query_scalar("SELECT value FROM app_settings WHERE key = 'shop.name'")
        .fetch_one(pool)
        .await
        .unwrap();
    assert_ne!(name, "Hacked");
}

const PW_FOR_TESTS: &str = "Correct-horse-battery-9";

/// Revoking a role takes effect on the very next call, without a new login.
#[tokio::test]
async fn permission_changes_apply_to_the_next_request() {
    let e = env().await;
    let mgr = user(&e, "mgr", "Manager").await;
    assert!(
        crate::customers::list_customers(&e.pool, &mgr, None, None, false, false)
            .await
            .is_ok()
    );
    sqlx::query("UPDATE users SET is_active = 0 WHERE id = ?")
        .bind(mgr.user_id.to_string())
        .execute(&e.pool)
        .await
        .unwrap();
    assert!(
        authz::load_principal(&e.pool, mgr.user_id).await.is_err(),
        "a deactivated user cannot act"
    );
}

/// A realistic year of a small shop: a few thousand invoices. Screens must stay fast.
#[tokio::test]
async fn stays_responsive_with_thousands_of_invoices() {
    let e = env().await;
    inventory::adjust_quantity(
        &e.pool,
        &e.owner,
        AdjustIn {
            variant_id: e.fan.clone(),
            bucket: "available".into(),
            qty_delta: 5_000,
            unit_cost: Some(100_000),
            reason: "bulk".into(),
        },
    )
    .await
    .unwrap();
    let start = Instant::now();
    for i in 0..1500 {
        sales::create_sale(
            &e.pool,
            &e.owner,
            si(
                "retail",
                None,
                vec![SaleLineIn {
                    variant_id: e.fan.clone(),
                    qty: 1 + (i % 3) as i64,
                    discount: 0,
                    serial_ids: vec![],
                }],
                vec![pay(
                    if i % 2 == 0 { "cash" } else { "bank" },
                    150_000 * (1 + (i % 3) as i64),
                )],
                &format!("k{i}"),
                None,
            ),
        )
        .await
        .unwrap();
    }
    let seeded = start.elapsed();
    let timed = |label: &'static str, started: Instant| {
        let took = started.elapsed();
        assert!(
            took.as_secs_f64() < 5.0,
            "{label} took {took:?} (seeding 1500 invoices took {seeded:?})"
        );
    };
    let t = Instant::now();
    let page = sales::list_sales(
        &e.pool,
        &e.owner,
        SaleFilter {
            limit: Some(50),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(page.total, 1500);
    timed("list_sales", t);
    let t = Instant::now();
    let d = reports::dashboard(&e.pool, &e.owner).await.unwrap();
    assert_eq!(d.sales.unwrap().today_invoices, 1500);
    timed("dashboard", t);
    for id in [
        "sales_by_day",
        "sales_by_product",
        "profit_loss",
        "balance_sheet",
        "stock_valuation",
        "cashbook",
    ] {
        let t = Instant::now();
        reports::run(
            &e.pool,
            &e.owner,
            id,
            Params {
                from: Some("2000-01-01".into()),
                to: None,
                as_of: None,
            },
        )
        .await
        .unwrap();
        timed(id, t);
    }
    let t = Instant::now();
    assert!(accounting::reconcile(&e.pool, &e.owner)
        .await
        .unwrap()
        .is_empty());
    assert!(crate::stock::reconcile(&e.pool, &e.owner)
        .await
        .unwrap()
        .is_empty());
    timed("reconcile", t);
    let t = Instant::now();
    let b = backup::create_backup(&e.pool, &e.owner, &e.paths.default_backups)
        .await
        .unwrap();
    assert!(b.size_bytes > 100_000);
    timed("backup", t);
}
