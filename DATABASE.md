# Database

Migrations: `crates/core/migrations/*.sql`, embedded and applied at startup by sqlx. Never edit an applied migration; add a new one.

## 0001_foundation

| Table                | Purpose                                                                          |
| -------------------- | -------------------------------------------------------------------------------- |
| `branches`           | Branch concept; single default branch (partial unique index).                    |
| `app_settings`       | Key/value configuration (defaults seeded by `db::bootstrap`, never overwritten). |
| `audit_logs`         | Append-only (UPDATE/DELETE blocked by triggers).                                 |
| `document_sequences` | Prefix/padding/next number per document type.                                    |

Conventions: UUIDv7 TEXT ids, UTC RFC3339 timestamps, money as INTEGER paisa, FK enforced on every connection.
Health: `db::status` reports schema version, WAL, FK, `integrity_check`, `foreign_key_check`.

## 0002_users_roles_settings_backup

| Table                                                    | Purpose                                                                                                                                          |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `users`                                                  | Argon2id hash, active flag, must-change-password, failed attempts / lockout, last login. Unique case-insensitive username.                       |
| `roles`, `permissions`, `role_permissions`, `user_roles` | RBAC. `user_roles` uses `ON DELETE RESTRICT`: roles/users in use cannot be removed. System roles seeded once; Owner always has every permission. |
| `binary_assets`                                          | Shop logo (PNG/JPEG) so backups carry it.                                                                                                        |
| `backup_history`                                         | Backups, pre-restore copies, staged/applied/failed restores.                                                                                     |

`app_settings` is now a closed, validated catalogue (see `crates/core/src/settings.rs`).
Permissions catalogue (34 keys) lives in `crates/core/src/authz.rs` and is synchronised at startup.

## 0003_catalogue_inventory_purchasing

| Table                                                                                                                              | Purpose                                                                                                                                                                                  |
| ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `brands`, `categories` (2 levels), `products`, `product_variants`                                                                  | Editable catalogue; prices per channel (purchase cost, retail, wholesale, optional installment) on the variant. SKU and barcode unique (case-insensitive; empty barcode stored as NULL). |
| `product_serials`, `serial_events`                                                                                                 | One row per physical unit with status and cost; event log of every status change (append-only).                                                                                          |
| `stock_movements` (append-only), `stock_balances`                                                                                  | Ledger and its cached projection.                                                                                                                                                        |
| `stock_adjustments`                                                                                                                | Numbered documents (ADJ-) for opening stock, count adjustments, bucket moves, serial status changes.                                                                                     |
| `suppliers`, `supplier_ledger_entries` (append-only, unique per kind+document), `supplier_payments` (append-only, idempotency key) | Supplier master, payable ledger, payments and reversals.                                                                                                                                 |
| `purchases`, `purchase_items`, `purchase_costs`, `purchase_receipts(+items)`, `purchase_returns(+items)`                           | Purchase documents (PO-, PRN-). Partial unique index blocks duplicate supplier invoice numbers.                                                                                          |
| `default_grants`                                                                                                                   | Tracks default-role permission grants applied by upgrades.                                                                                                                               |

## 0004_accounting_customers_sales

| Table                                                                                                                                              | Purpose                                               |
| -------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `accounts`                                                                                                                                         | Chart of accounts (code unique, type, normal side).   |
| `journal_entries` (append-only, `posting_key` unique, `reverses_id` unique) / `journal_lines` (append-only; CHECK exactly one of debit/credit > 0) | The general ledger.                                   |
| `customers`, `customer_ledger_entries` (append-only)                                                                                               | Customer master and receivable ledger.                |
| `sales`, `sale_items` (one row per serial unit, with cost snapshot), `sale_payments` (append-only receipts, reversals link to the original)        | Sales documents. `client_key` unique for idempotency. |

## 0005_installments_wholesale

| Table                                                                                                                                                                         | Purpose                                                                                                                                |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `price_tiers`, `customers.price_tier_id`, `customer_prices`                                                                                                                   | Wholesale tiers and customer-specific prices.                                                                                          |
| `installment_agreements`                                                                                                                                                      | One per installment sale: cash/installment price, down payment, principal, markup, fees, total payable, frequency, recognition policy. |
| `installment_charges`, `installment_schedule` (amounts/dates immutable; only `superseded` may change), `installment_reschedules`                                              | Explicit fees, the schedule and its history.                                                                                           |
| `installment_collections` (append-only; `kind` payment/rebate; reversals link to the original), `collection_allocations` (append-only), `installment_late_fees` (append-only) | Money received and how it was applied.                                                                                                 |
| `installment_followups`                                                                                                                                                       | Overdue follow-up notes and promised dates.                                                                                            |

## P5 tables (migration 0006)

| Table                                             | Purpose                                                                                                          |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `sale_returns`, `sale_return_items`               | Return requests, per-unit value/tax/cost and the inspection outcome.                                             |
| `sale_refunds` (append-only)                      | Money paid back, linked to the return and the sale.                                                              |
| `warranty_cases`, `warranty_events` (append-only) | Service cases and their history.                                                                                 |
| `expense_categories`, `expenses`                  | Categories mapped to accounts; expenses with status, approval and void details.                                  |
| `cash_sessions`                                   | Opening, expected, counted cash and variance; one open session at a time; locked once closed; cannot be deleted. |

`ux_sale_items_serial` (unique) was replaced by a plain index so a returned unit can be sold again.

## Loans (migration 0007)

| Table                            | Purpose                                                                                                                                                                                                |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `loans`                          | One per borrowing: lender, kind (bank/personal), principal, annual rate, repayment (emi/flexible), term, funding (received/opening), fee, status. Terms are locked by trigger; rows cannot be deleted. |
| `loan_schedule` (immutable)      | EMI instalments: due date, principal, interest.                                                                                                                                                        |
| `loan_payments` (append-only)    | Repayments and settlements split into principal and interest; reversals are negative rows linked to the original.                                                                                      |
| `loan_allocations` (append-only) | How each EMI payment was applied to instalments.                                                                                                                                                       |
