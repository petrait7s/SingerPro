-- P8: money the shop has BORROWED (bank loans with an EMI schedule, personal loans with flexible repayment).
-- Amounts are integer paisa. Schedule, payments and allocations are append-only; a loan row may change only
-- its status (active -> closed on full repayment or early settlement, back to active if that payment is reversed).

CREATE TABLE loans (
    id                TEXT PRIMARY KEY,
    number            TEXT NOT NULL UNIQUE,
    kind              TEXT NOT NULL CHECK (kind IN ('bank', 'personal')),
    lender            TEXT NOT NULL,
    lender_contact    TEXT NOT NULL DEFAULT '',
    account_ref       TEXT NOT NULL DEFAULT '',
    purpose           TEXT NOT NULL DEFAULT '',
    principal         INTEGER NOT NULL CHECK (principal > 0),
    rate_bp           INTEGER NOT NULL DEFAULT 0 CHECK (rate_bp BETWEEN 0 AND 10000),
    repayment         TEXT NOT NULL CHECK (repayment IN ('emi', 'flexible')),
    term_count        INTEGER CHECK (term_count IS NULL OR term_count BETWEEN 1 AND 360),
    frequency         TEXT CHECK (frequency IS NULL OR frequency IN ('monthly', 'weekly')),
    first_due_date    TEXT,
    taken_on          TEXT NOT NULL,
    funding           TEXT NOT NULL CHECK (funding IN ('received', 'opening')),
    received_method   TEXT CHECK (received_method IS NULL OR received_method IN ('cash', 'bank', 'mobile_wallet')),
    processing_fee    INTEGER NOT NULL DEFAULT 0 CHECK (processing_fee >= 0),
    status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
    closed_on         TEXT,
    closed_by_payment TEXT,
    notes             TEXT NOT NULL DEFAULT '',
    client_key        TEXT UNIQUE,
    created_by        TEXT,
    created_at        TEXT NOT NULL,
    CHECK ((repayment = 'emi') = (term_count IS NOT NULL AND frequency IS NOT NULL AND first_due_date IS NOT NULL)),
    CHECK ((funding = 'received') = (received_method IS NOT NULL))
);
CREATE INDEX ix_loans_status ON loans (status, kind);

CREATE TRIGGER trg_loans_terms_locked BEFORE UPDATE ON loans
WHEN NEW.principal <> OLD.principal OR NEW.rate_bp <> OLD.rate_bp OR NEW.kind <> OLD.kind
  OR NEW.repayment <> OLD.repayment OR NEW.taken_on <> OLD.taken_on OR NEW.funding <> OLD.funding
  OR NEW.processing_fee <> OLD.processing_fee OR NEW.number <> OLD.number
  OR COALESCE(NEW.term_count, -1) <> COALESCE(OLD.term_count, -1)
  OR COALESCE(NEW.first_due_date, '') <> COALESCE(OLD.first_due_date, '')
  OR COALESCE(NEW.received_method, '') <> COALESCE(OLD.received_method, '')
BEGIN SELECT RAISE(ABORT, 'loan terms are locked once recorded'); END;
CREATE TRIGGER trg_loans_no_delete BEFORE DELETE ON loans
BEGIN SELECT RAISE(ABORT, 'loans cannot be deleted'); END;

CREATE TABLE loan_schedule (
    id        TEXT PRIMARY KEY,
    loan_id   TEXT NOT NULL REFERENCES loans (id) ON DELETE RESTRICT,
    seq       INTEGER NOT NULL,
    due_date  TEXT NOT NULL,
    principal INTEGER NOT NULL CHECK (principal >= 0),
    interest  INTEGER NOT NULL CHECK (interest >= 0),
    UNIQUE (loan_id, seq)
);
CREATE INDEX ix_loan_schedule_due ON loan_schedule (due_date);
CREATE TRIGGER trg_loan_schedule_no_update BEFORE UPDATE ON loan_schedule
BEGIN SELECT RAISE(ABORT, 'loan_schedule is immutable'); END;
CREATE TRIGGER trg_loan_schedule_no_delete BEFORE DELETE ON loan_schedule
BEGIN SELECT RAISE(ABORT, 'loan_schedule is immutable'); END;

-- amount > 0 = money paid to the lender; a reversal repeats the row with negative amounts and links to it.
CREATE TABLE loan_payments (
    id             TEXT PRIMARY KEY,
    loan_id        TEXT NOT NULL REFERENCES loans (id) ON DELETE RESTRICT,
    receipt_no     TEXT NOT NULL UNIQUE,
    kind           TEXT NOT NULL CHECK (kind IN ('payment', 'settlement')),
    amount         INTEGER NOT NULL CHECK (amount <> 0),
    principal_part INTEGER NOT NULL,
    interest_part  INTEGER NOT NULL,
    method         TEXT NOT NULL CHECK (method IN ('cash', 'bank', 'mobile_wallet', 'cheque', 'other')),
    paid_on        TEXT NOT NULL,
    reference      TEXT NOT NULL DEFAULT '',
    note           TEXT NOT NULL DEFAULT '',
    reverses_id    TEXT UNIQUE REFERENCES loan_payments (id) ON DELETE RESTRICT,
    client_key     TEXT UNIQUE,
    created_by     TEXT,
    created_at     TEXT NOT NULL,
    CHECK (amount = principal_part + interest_part)
);
CREATE INDEX ix_loan_payments_loan ON loan_payments (loan_id, paid_on);
CREATE TRIGGER trg_loan_payments_no_update BEFORE UPDATE ON loan_payments
BEGIN SELECT RAISE(ABORT, 'loan_payments is append-only'); END;
CREATE TRIGGER trg_loan_payments_no_delete BEFORE DELETE ON loan_payments
BEGIN SELECT RAISE(ABORT, 'loan_payments is append-only'); END;

CREATE TABLE loan_allocations (
    id          TEXT PRIMARY KEY,
    payment_id  TEXT NOT NULL REFERENCES loan_payments (id) ON DELETE RESTRICT,
    schedule_id TEXT NOT NULL REFERENCES loan_schedule (id) ON DELETE RESTRICT,
    principal   INTEGER NOT NULL,
    interest    INTEGER NOT NULL
);
CREATE INDEX ix_loan_alloc_schedule ON loan_allocations (schedule_id);
CREATE TRIGGER trg_loan_alloc_no_update BEFORE UPDATE ON loan_allocations
BEGIN SELECT RAISE(ABORT, 'loan_allocations is append-only'); END;
CREATE TRIGGER trg_loan_alloc_no_delete BEFORE DELETE ON loan_allocations
BEGIN SELECT RAISE(ABORT, 'loan_allocations is append-only'); END;
