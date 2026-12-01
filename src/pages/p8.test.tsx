import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { App } from "../shell/App";

type H = (a: Record<string, unknown> | undefined) => unknown;
const ALL = ["loans.view", "loans.manage", "loans.repay", "loans.settle", "loans.reverse"];
const who = (perms: string[]) => ({
  user_id: "u1",
  username: "acct",
  full_name: "Accounts One",
  must_change_password: false,
  roles: ["Accountant"],
  permissions: perms,
});

function backend(h: Record<string, H>) {
  invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
    const fn = h[cmd];
    if (!fn) throw { code: "unknown", message: `unhandled ${cmd}` };
    return fn(args);
  });
}

const row = {
  id: "l1",
  number: "LN-000001",
  kind: "bank",
  lender: "Sonali Bank PLC",
  purpose: "Working capital",
  principal: 12000000,
  rate_bp: 1200,
  repayment: "emi",
  term_count: 12,
  frequency: "monthly",
  taken_on: "2026-01-01",
  status: "active",
  principal_paid: 0,
  interest_paid: 0,
  outstanding: 12000000,
  installment: 1066186,
  next_due_date: "2026-02-01",
  next_due_amount: 1066186,
  overdue_amount: 1066186,
  overdue_count: 1,
  paid_installments: 0,
};
const items = [1, 2, 3].map((seq) => ({
  id: `s${seq}`,
  seq,
  due_date: `2026-0${seq + 1}-01`,
  principal: 946186,
  interest: 120000,
  paid_principal: 0,
  paid_interest: 0,
  remaining: 1066186,
  status: seq === 1 ? "overdue" : "pending",
  days_overdue: seq === 1 ? 10 : 0,
}));
const detail = {
  loan: row,
  lender_contact: "",
  account_ref: "WC-1",
  notes: "",
  funding: "received",
  received_method: "bank",
  processing_fee: 0,
  first_due_date: "2026-02-01",
  closed_on: null,
  total_interest_scheduled: 794232,
  items,
  payments: [],
};
const base = {
  setup_status: () => ({ needs_setup: false, startup_notice: null }),
  session: () => who(ALL),
  branding: () => ({
    shop_name: "Singer Pro",
    shop_address: "",
    shop_phone: "",
    shop_email: "",
    invoice_footer: "",
    currency_symbol: "৳",
    language: "en",
  }),
  logo_get: () => null,
  db_status: () => ({
    schema_version: 7,
    journal_mode: "wal",
    foreign_keys: true,
    integrity_ok: true,
    integrity_detail: [],
  }),
  backup_status: () => ({ last_backup_at: null, reminder_days: 7, overdue: false }),
  dashboard_get: () => ({
    today: "2026-02-11",
    sales: null,
    money: null,
    stock: null,
    installments: null,
    pending: {
      returns_awaiting_inspection: null,
      expenses_awaiting_approval: null,
      open_warranty_cases: null,
    },
    last_days: [],
  }),
  loans_list: () => ({
    rows: [row],
    borrowed_total: 12000000,
    outstanding_total: 12000000,
    overdue_total: 1066186,
    interest_paid_total: 0,
    due_next_30_days: 2132372,
  }),
  loan_get: () => detail,
};

beforeEach(() => {
  invoke.mockReset();
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
});

async function openLoans() {
  render(<App />);
  await screen.findByText("Accounts One");
  fireEvent.click(screen.getByRole("button", { name: /^Loans/ }));
}

describe("Loans", () => {
  it("lists loans with totals and overdue state, and opens the schedule", async () => {
    backend(base);
    await openLoans();
    const kpis = await screen.findByTestId("loan-kpis");
    expect(within(kpis).getByText("৳1,20,000.00")).toBeTruthy();
    expect(screen.getByText("৳10,661.86 overdue")).toBeTruthy();
    fireEvent.click(screen.getByText("Sonali Bank PLC"));
    const panel = await screen.findByRole("dialog", { name: "Sonali Bank PLC" });
    expect(within(panel).getByText("overdue 10d")).toBeTruthy();
    expect(within(panel).getAllByText("৳10,661.86").length).toBeGreaterThan(0);
  });

  it("previews how an EMI payment is split and sends only the amount", async () => {
    const repay = vi.fn(() => ({
      payment_id: "p1",
      receipt_no: "LPY-000001",
      principal: 946186,
      interest: 120000,
      outstanding: 11053814,
      closed: false,
    }));
    backend({ ...base, loan_repay: repay });
    await openLoans();
    fireEvent.click(await screen.findByText("Sonali Bank PLC"));
    fireEvent.click(await screen.findByRole("button", { name: /Record repayment/ }));
    const dlg = await screen.findByRole("dialog", { name: "Repay Sonali Bank PLC" });
    expect(
      within(dlg).getByText(/Applied as ৳1,200.00 interest and ৳9,461.86 principal/),
    ).toBeTruthy();
    fireEvent.click(within(dlg).getByRole("button", { name: "Record repayment" }));
    await waitFor(() => expect(repay).toHaveBeenCalled());
    const arg = (repay.mock.calls[0] as unknown as [{ repay: Record<string, unknown> }])[0].repay;
    expect(arg).toMatchObject({ loan_id: "l1", amount: 1066186, interest: 0, method: "bank" });
    expect(String(arg.client_key).length).toBeGreaterThan(8);
  });

  it("refuses an EMI overpayment before it reaches the server", async () => {
    const repay = vi.fn();
    backend({ ...base, loan_repay: repay });
    await openLoans();
    fireEvent.click(await screen.findByText("Sonali Bank PLC"));
    fireEvent.click(await screen.findByRole("button", { name: /Record repayment/ }));
    const dlg = await screen.findByRole("dialog", { name: "Repay Sonali Bank PLC" });
    fireEvent.change(within(dlg).getByLabelText("Amount paid (৳)"), { target: { value: "50000" } });
    expect(await within(dlg).findByText(/more than the schedule still requires/)).toBeTruthy();
    expect(
      (within(dlg).getByRole("button", { name: "Record repayment" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(repay).not.toHaveBeenCalled();
  });

  it("new loan shows a live summary from the server and saves exact values", async () => {
    const create = vi.fn(() => "l9");
    const preview = vi.fn(() => ({
      installment: 1066186,
      total_interest: 794232,
      total_payable: 12794232,
      rows: [{ seq: 1, due_date: "2026-03-01", principal: 946186, interest: 120000 }],
    }));
    backend({ ...base, loan_preview: preview, loan_create: create });
    await openLoans();
    fireEvent.click(await screen.findByRole("button", { name: /New loan/ }));
    const dlg = await screen.findByRole("dialog", { name: "New loan" });
    fireEvent.change(within(dlg).getByLabelText("Bank"), { target: { value: "Sonali Bank PLC" } });
    fireEvent.change(within(dlg).getByLabelText("Amount borrowed (৳)"), {
      target: { value: "1,20,000" },
    });
    fireEvent.change(within(dlg).getByLabelText(/Interest % per year/), {
      target: { value: "12.5" },
    });
    expect(await within(dlg).findByText("৳10,661.86", {}, { timeout: 2000 })).toBeTruthy();
    expect(within(dlg).getByText("৳1,27,942.32")).toBeTruthy();
    fireEvent.click(within(dlg).getByRole("button", { name: "Save loan" }));
    await waitFor(() => expect(create).toHaveBeenCalled());
    const loan = (create.mock.calls[0] as unknown as [{ loan: Record<string, unknown> }])[0].loan;
    expect(loan).toMatchObject({
      kind: "bank",
      lender: "Sonali Bank PLC",
      principal: 12000000,
      rate_bp: 1250,
      repayment: "emi",
      term_count: 12,
      funding: "received",
      received_method: "bank",
    });
  });

  it("a view-only user sees loans but no action buttons", async () => {
    backend({ ...base, session: () => who(["loans.view"]) });
    await openLoans();
    expect(await screen.findByText("Sonali Bank PLC")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /New loan/ })).toBeNull();
    fireEvent.click(screen.getByText("Sonali Bank PLC"));
    await screen.findByRole("dialog", { name: "Sonali Bank PLC" });
    expect(screen.queryByRole("button", { name: /Record repayment/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Settle early" })).toBeNull();
  });
});
