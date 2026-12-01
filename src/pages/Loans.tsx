import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Banknote,
  CalendarClock,
  CheckCircle2,
  Landmark,
  Plus,
  Receipt,
  RotateCcw,
  Search,
  TrendingDown,
  UserRound,
} from "lucide-react";
import {
  api,
  toApiError,
  type LoanDetail,
  type LoanIn,
  type LoanItem,
  type LoanPreview,
  type LoanRow,
  type LoanSettleQuote,
} from "../lib/api";
import { useAuth } from "../lib/auth";
import { useLoad } from "../lib/useLoad";
import { formatPaisa, newKey, percentToBp, todayDhakaIso } from "../lib/format";
import { Badge, Card, EmptyState } from "../ui/Card";
import { Button, Field, Input, Modal, Select, useToast } from "../ui/controls";
import { MoneyInput } from "../ui/MoneyInput";
import { SlideOver } from "../ui/SlideOver";

const METHOD: Record<string, string> = {
  cash: "Cash",
  bank: "Bank transfer",
  mobile_wallet: "Mobile wallet",
  cheque: "Cheque",
  other: "Other",
};
const ITEM_TONE: Record<LoanItem["status"], "ok" | "bad" | "neutral"> = {
  paid: "ok",
  partial: "neutral",
  pending: "neutral",
  overdue: "bad",
  waived: "neutral",
};
const rate = (bp: number) =>
  bp === 0 ? "Interest-free" : `${(bp / 100).toFixed(2).replace(/\.?0+$/, "")}% p.a.`;
const pct = (part: number, whole: number) =>
  whole <= 0 ? 0 : Math.min(100, Math.round((part / whole) * 100));

export function LoansPage() {
  const { can } = useAuth();
  const [kind, setKind] = useState<"" | "bank" | "personal">("");
  const [status, setStatus] = useState<"active" | "closed" | "">("active");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const list = useLoad(
    () => api.loansList({ kind: kind || null, status: status || null, search: search || null }),
    [kind, status, search],
  );
  const page = list.data;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-4 gap-4" data-testid="loan-kpis">
        <Kpi
          icon={<TrendingDown size={18} />}
          label="Outstanding"
          value={page ? formatPaisa(page.outstanding_total) : "…"}
          footer={
            page && page.borrowed_total > 0 ? (
              <Progress
                value={pct(page.borrowed_total - page.outstanding_total, page.borrowed_total)}
                label="repaid"
              />
            ) : undefined
          }
        />
        <Kpi
          icon={<AlertTriangle size={18} />}
          label="Overdue"
          value={page ? formatPaisa(page.overdue_total) : "…"}
          tone={page && page.overdue_total > 0 ? "bad" : undefined}
          hint={
            page && page.overdue_total > 0 ? "Pay to avoid penalty interest" : "Nothing overdue"
          }
        />
        <Kpi
          icon={<CalendarClock size={18} />}
          label="Due in the next 30 days"
          value={page ? formatPaisa(page.due_next_30_days) : "…"}
          hint="Instalments including interest"
        />
        <Kpi
          icon={<Receipt size={18} />}
          label="Interest paid to date"
          value={page ? formatPaisa(page.interest_paid_total) : "…"}
          hint="Booked to Loan Interest Expense"
        />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Segmented
          value={kind}
          onChange={setKind}
          options={[
            ["", "All loans"],
            ["bank", "Bank"],
            ["personal", "Personal"],
          ]}
        />
        <Select
          className="!w-36"
          aria-label="Loan status"
          value={status}
          onChange={(e) => setStatus(e.target.value as typeof status)}
        >
          <option value="active">Active</option>
          <option value="closed">Closed</option>
          <option value="">All statuses</option>
        </Select>
        <label className="flex w-64 items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-ink-2 focus-within:border-teal">
          <Search size={15} />
          <input
            aria-label="Search loans"
            placeholder="Lender, loan no. or purpose"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full bg-transparent text-[13px] text-navy outline-none placeholder:text-slate-400"
          />
        </label>
        {can("loans.manage") && (
          <Button className="ml-auto" variant="primary" onClick={() => setCreating(true)}>
            <Plus size={15} />
            New loan
          </Button>
        )}
      </div>

      {list.error && (
        <p role="alert" className="text-[13px] text-danger">
          {list.error}
        </p>
      )}

      <Card className="!p-0">
        {page && page.rows.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title={status === "closed" ? "No closed loans" : "No loans recorded"}
              hint="Record bank loans with their EMI schedule, or personal loans repaid when convenient. Every payment is posted to the books."
            />
          </div>
        ) : (
          <table className="w-full text-[13px]">
            <thead>
              <tr className="border-b border-line text-left text-[11px] font-semibold tracking-wide text-ink-2 uppercase">
                <th className="py-3 pl-5">Lender</th>
                <th>Terms</th>
                <th className="num">Borrowed</th>
                <th className="w-[220px] pl-6">Outstanding</th>
                <th>Next due</th>
                <th className="pr-5" />
              </tr>
            </thead>
            <tbody>
              {page?.rows.map((l) => (
                <tr
                  key={l.id}
                  onClick={() => setOpen(l.id)}
                  className="cursor-pointer border-b border-line/70 transition-colors last:border-0 hover:bg-mint/40"
                >
                  <td className="py-3 pl-5">
                    <div className="flex items-center gap-3">
                      <Avatar row={l} />
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-navy">{l.lender}</p>
                        <p className="truncate text-[11px] text-ink-2">
                          {l.number}
                          {l.purpose ? ` · ${l.purpose}` : ""}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td>
                    <p>{rate(l.rate_bp)}</p>
                    <p className="text-[11px] text-ink-2">
                      {l.repayment === "emi"
                        ? `${l.term_count} ${l.frequency === "weekly" ? "weekly" : "monthly"} · EMI ${formatPaisa(l.installment)}`
                        : "Flexible repayment"}
                    </p>
                  </td>
                  <td className="num">{formatPaisa(l.principal)}</td>
                  <td className="pl-6">
                    <p className="font-semibold tabular-nums text-navy">
                      {formatPaisa(l.outstanding)}
                    </p>
                    <Progress value={pct(l.principal_paid, l.principal)} label="repaid" compact />
                  </td>
                  <td>
                    <NextDue row={l} />
                  </td>
                  <td className="pr-5 text-right" onClick={(e) => e.stopPropagation()}>
                    <Button variant="ghost" onClick={() => setOpen(l.id)}>
                      Open
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      {open && (
        <LoanPanel loanId={open} onClose={() => setOpen(null)} onChanged={() => list.reload()} />
      )}
      {creating && (
        <NewLoanModal
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            list.reload();
            setOpen(id);
          }}
        />
      )}
    </div>
  );
}

// ------------------------------------------------------------------ small pieces

function Kpi({
  icon,
  label,
  value,
  hint,
  tone,
  footer,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  hint?: string;
  tone?: "bad";
  footer?: React.ReactNode;
}) {
  return (
    <div className="rounded-(--radius-card) border border-line bg-surface p-4 shadow-card">
      <div className="flex items-center gap-2 text-ink-2">
        <span
          className={`grid size-7 place-items-center rounded-lg ${tone === "bad" ? "bg-red-50 text-danger" : "bg-mint text-teal-deep"}`}
        >
          {icon}
        </span>
        <p className="text-[11px] font-semibold tracking-wide uppercase">{label}</p>
      </div>
      <p
        className={`metric-display mt-2 text-[22px] font-bold ${tone === "bad" ? "text-danger" : "text-navy"}`}
      >
        {value}
      </p>
      {hint && <p className="mt-0.5 text-[11px] text-ink-2">{hint}</p>}
      {footer && <div className="mt-2">{footer}</div>}
    </div>
  );
}

function Progress({ value, label, compact }: { value: number; label: string; compact?: boolean }) {
  return (
    <div className={compact ? "mt-1" : ""}>
      <div
        className={`overflow-hidden rounded-full bg-slate-100 ${compact ? "h-1.5 w-40" : "h-2"}`}
        role="progressbar"
        aria-valuenow={value}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`${value}% ${label}`}
      >
        <div
          className="h-full rounded-full bg-teal transition-[width] duration-500"
          style={{ width: `${value}%` }}
        />
      </div>
      <p className="mt-0.5 text-[11px] text-ink-2">
        {value}% {label}
      </p>
    </div>
  );
}

function Segmented<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (v: T) => void;
  options: [T, string][];
}) {
  return (
    <div role="tablist" className="inline-flex rounded-lg border border-line bg-surface p-0.5">
      {options.map(([v, label]) => (
        <button
          key={v || "all"}
          role="tab"
          aria-selected={value === v}
          onClick={() => onChange(v)}
          className={`rounded-md px-3.5 py-1.5 text-[13px] font-semibold transition-colors ${value === v ? "bg-navy text-white shadow-sm" : "text-ink-2 hover:text-navy"}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function Avatar({ row }: { row: LoanRow }) {
  return (
    <span
      className={`grid size-9 shrink-0 place-items-center rounded-full ${row.kind === "bank" ? "bg-navy text-teal-glow" : "bg-mint text-teal-deep"}`}
      aria-hidden="true"
    >
      {row.kind === "bank" ? <Landmark size={16} /> : <UserRound size={16} />}
    </span>
  );
}

function NextDue({ row }: { row: LoanRow }) {
  if (row.status === "closed")
    return (
      <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-teal-deep">
        <CheckCircle2 size={14} /> Closed
      </span>
    );
  if (row.overdue_amount > 0)
    return (
      <div>
        <Badge tone="bad">{formatPaisa(row.overdue_amount)} overdue</Badge>
        <p className="mt-0.5 text-[11px] text-ink-2">{row.overdue_count} instalment(s)</p>
      </div>
    );
  if (!row.next_due_date) return <span className="text-[12px] text-ink-2">When convenient</span>;
  return (
    <div>
      <p className="font-semibold tabular-nums">{formatPaisa(row.next_due_amount)}</p>
      <p className="text-[11px] text-ink-2">{row.next_due_date}</p>
    </div>
  );
}

// ------------------------------------------------------------------ detail panel

function LoanPanel({
  loanId,
  onClose,
  onChanged,
}: {
  loanId: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { can } = useAuth();
  const toast = useToast();
  const d = useLoad<LoanDetail>(() => api.loanGet(loanId), [loanId]);
  const [tab, setTab] = useState<"schedule" | "payments" | "details">("schedule");
  const [modal, setModal] = useState<
    null | "repay" | "settle" | { reverse: string; receipt: string }
  >(null);
  const loan = d.data?.loan;
  const active = loan?.status === "active";
  function changed(msg: string) {
    setModal(null);
    d.reload();
    onChanged();
    toast("ok", msg);
  }
  return (
    <SlideOver
      title={loan?.lender ?? "Loan"}
      subtitle={
        loan
          ? `${loan.number} · ${loan.kind === "bank" ? "Bank loan" : "Personal loan"} · taken ${loan.taken_on}`
          : undefined
      }
      badge={loan && <Badge tone={active ? "neutral" : "ok"}>{active ? "active" : "closed"}</Badge>}
      onClose={onClose}
      actions={
        loan &&
        active && (
          <>
            {can("loans.repay") && (
              <Button variant="primary" onClick={() => setModal("repay")}>
                <Banknote size={15} />
                Record repayment
              </Button>
            )}
            {can("loans.settle") && (
              <Button onClick={() => setModal("settle")}>Settle early</Button>
            )}
          </>
        )
      }
    >
      {d.error && (
        <p role="alert" className="text-[13px] text-danger">
          {d.error}
        </p>
      )}
      {d.data && loan && (
        <div className="space-y-5">
          <div className="grid grid-cols-3 gap-3">
            <Mini label="Outstanding" value={formatPaisa(loan.outstanding)} strong />
            <Mini
              label={loan.overdue_amount > 0 ? "Overdue" : "Next due"}
              value={
                loan.overdue_amount > 0
                  ? formatPaisa(loan.overdue_amount)
                  : loan.next_due_date
                    ? formatPaisa(loan.next_due_amount)
                    : "—"
              }
              hint={
                loan.overdue_amount > 0
                  ? `${loan.overdue_count} instalment(s)`
                  : (loan.next_due_date ?? (active ? "Flexible" : "Closed"))
              }
              bad={loan.overdue_amount > 0}
            />
            <Mini
              label="Interest paid"
              value={formatPaisa(loan.interest_paid)}
              hint={`of ${formatPaisa(d.data.total_interest_scheduled)} scheduled`}
            />
          </div>
          <Progress
            value={pct(loan.principal_paid, loan.principal)}
            label={`of ${formatPaisa(loan.principal)} principal repaid`}
          />

          <div role="tablist" className="flex gap-1 border-b border-line">
            {(
              [
                [
                  "schedule",
                  loan.repayment === "emi" ? `Schedule (${d.data.items.length})` : "Schedule",
                ],
                ["payments", `Payments (${d.data.payments.length})`],
                ["details", "Details"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                role="tab"
                aria-selected={tab === id}
                onClick={() => setTab(id)}
                className={`-mb-px border-b-2 px-3 py-2 text-[13px] font-semibold transition-colors ${tab === id ? "border-teal text-navy" : "border-transparent text-ink-2 hover:text-navy"}`}
              >
                {label}
              </button>
            ))}
          </div>

          {tab === "schedule" &&
            (loan.repayment === "emi" ? (
              <table className="w-full text-[12px]">
                <thead>
                  <tr className="text-left text-ink-2">
                    <th className="pb-2">#</th>
                    <th>Due</th>
                    <th className="num">Principal</th>
                    <th className="num">Interest</th>
                    <th className="num">Instalment</th>
                    <th className="num">Left</th>
                    <th className="pl-3">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {d.data.items.map((x) => (
                    <tr key={x.id} className="border-t border-line">
                      <td className="py-1.5 text-ink-2">{x.seq}</td>
                      <td>{x.due_date}</td>
                      <td className="num">{formatPaisa(x.principal)}</td>
                      <td className="num">{formatPaisa(x.interest)}</td>
                      <td className="num font-semibold">{formatPaisa(x.principal + x.interest)}</td>
                      <td className="num">{x.remaining ? formatPaisa(x.remaining) : "—"}</td>
                      <td className="pl-3">
                        <Badge tone={ITEM_TONE[x.status]}>
                          {x.status === "overdue" ? `overdue ${x.days_overdue}d` : x.status}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="rounded-lg bg-surface p-4 text-[13px] text-ink-2">
                This loan has no fixed schedule. Record repayments whenever you pay; enter how much
                of each payment is interest so the books show the true cost of borrowing.
              </p>
            ))}

          {tab === "payments" &&
            (d.data.payments.length === 0 ? (
              <p className="text-[13px] text-ink-2">No repayments yet.</p>
            ) : (
              <table className="w-full text-[12px]">
                <thead>
                  <tr className="text-left text-ink-2">
                    <th className="pb-2">Date</th>
                    <th>Receipt</th>
                    <th>Method</th>
                    <th className="num">Principal</th>
                    <th className="num">Interest</th>
                    <th className="num">Total</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {d.data.payments.map((pm) => (
                    <tr
                      key={pm.id}
                      className={`border-t border-line ${pm.reversed || pm.reverses_id ? "text-ink-2" : ""}`}
                    >
                      <td className="py-1.5">{pm.paid_on}</td>
                      <td>
                        {pm.receipt_no}
                        {pm.kind === "settlement" && (
                          <span className="ml-1 text-[10px] font-semibold text-teal-deep uppercase">
                            settlement
                          </span>
                        )}
                        {pm.reverses_id && (
                          <span className="ml-1 text-[10px] font-semibold text-danger uppercase">
                            reversal
                          </span>
                        )}
                        {pm.reversed && (
                          <span className="ml-1 text-[10px] font-semibold uppercase">reversed</span>
                        )}
                      </td>
                      <td>{METHOD[pm.method] ?? pm.method}</td>
                      <td className="num">{formatPaisa(pm.principal_part)}</td>
                      <td className="num">{formatPaisa(pm.interest_part)}</td>
                      <td className="num font-semibold">{formatPaisa(pm.amount)}</td>
                      <td className="text-right">
                        {can("loans.reverse") && !pm.reversed && !pm.reverses_id && (
                          <button
                            onClick={() => setModal({ reverse: pm.id, receipt: pm.receipt_no })}
                            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-ink-2 hover:bg-red-50 hover:text-danger"
                            aria-label={`Reverse ${pm.receipt_no}`}
                          >
                            <RotateCcw size={12} /> Reverse
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}

          {tab === "details" && (
            <dl className="grid grid-cols-[160px_1fr] gap-x-4 gap-y-2 rounded-lg bg-surface p-4 text-[13px]">
              <dt className="text-ink-2">Amount borrowed</dt>
              <dd className="font-semibold">{formatPaisa(loan.principal)}</dd>
              <dt className="text-ink-2">Interest rate</dt>
              <dd>
                {rate(loan.rate_bp)}
                {loan.rate_bp ? " · reducing balance" : ""}
              </dd>
              <dt className="text-ink-2">Repayment</dt>
              <dd>
                {loan.repayment === "emi"
                  ? `${loan.term_count} ${loan.frequency} instalments of ${formatPaisa(loan.installment)} from ${d.data.first_due_date}`
                  : "Flexible"}
              </dd>
              <dt className="text-ink-2">Funding</dt>
              <dd>
                {d.data.funding === "opening"
                  ? "Existing loan brought into Singer Pro"
                  : `Received by ${METHOD[d.data.received_method ?? ""] ?? d.data.received_method}`}
              </dd>
              {d.data.processing_fee > 0 && (
                <>
                  <dt className="text-ink-2">Processing fee</dt>
                  <dd>{formatPaisa(d.data.processing_fee)}</dd>
                </>
              )}
              {d.data.account_ref && (
                <>
                  <dt className="text-ink-2">Loan account no.</dt>
                  <dd>{d.data.account_ref}</dd>
                </>
              )}
              {d.data.lender_contact && (
                <>
                  <dt className="text-ink-2">Lender contact</dt>
                  <dd>{d.data.lender_contact}</dd>
                </>
              )}
              {loan.purpose && (
                <>
                  <dt className="text-ink-2">Purpose</dt>
                  <dd>{loan.purpose}</dd>
                </>
              )}
              {d.data.closed_on && (
                <>
                  <dt className="text-ink-2">Closed on</dt>
                  <dd>{d.data.closed_on}</dd>
                </>
              )}
              {d.data.notes && (
                <>
                  <dt className="text-ink-2">Notes</dt>
                  <dd className="whitespace-pre-wrap">{d.data.notes}</dd>
                </>
              )}
            </dl>
          )}
        </div>
      )}
      {modal === "repay" && d.data && (
        <RepayModal detail={d.data} onClose={() => setModal(null)} onDone={(m) => changed(m)} />
      )}
      {modal === "settle" && d.data && (
        <SettleModal detail={d.data} onClose={() => setModal(null)} onDone={(m) => changed(m)} />
      )}
      {modal && typeof modal === "object" && (
        <ReverseModal
          paymentId={modal.reverse}
          receipt={modal.receipt}
          onClose={() => setModal(null)}
          onDone={(m) => changed(m)}
        />
      )}
    </SlideOver>
  );
}

function Mini({
  label,
  value,
  hint,
  strong,
  bad,
}: {
  label: string;
  value: string;
  hint?: string;
  strong?: boolean;
  bad?: boolean;
}) {
  return (
    <div className="rounded-lg border border-line bg-surface p-3">
      <p className="text-[11px] font-semibold tracking-wide text-ink-2 uppercase">{label}</p>
      <p
        className={`metric-display mt-1 ${strong ? "text-[20px]" : "text-[17px]"} font-bold ${bad ? "text-danger" : "text-navy"}`}
      >
        {value}
      </p>
      {hint && <p className="text-[11px] text-ink-2">{hint}</p>}
    </div>
  );
}

function MethodSelect({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <Select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      {Object.entries(METHOD).map(([k, v]) => (
        <option key={k} value={k}>
          {v}
        </option>
      ))}
    </Select>
  );
}

// ------------------------------------------------------------------ actions

function RepayModal({
  detail,
  onClose,
  onDone,
}: {
  detail: LoanDetail;
  onClose: () => void;
  onDone: (msg: string) => void;
}) {
  const l = detail.loan;
  const emi = l.repayment === "emi";
  const allLeft = detail.items.reduce((s, x) => s + x.remaining, 0);
  const suggested = emi ? (l.overdue_amount > 0 ? l.overdue_amount : l.next_due_amount) : null;
  const [amount, setAmount] = useState<number | null>(suggested);
  const [interest, setInterest] = useState<number | null>(0);
  const [method, setMethod] = useState("bank");
  const [paidOn, setPaidOn] = useState(todayDhakaIso());
  const [reference, setReference] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [key] = useState(newKey);
  // How an EMI payment will be split, mirroring the server: interest first, oldest instalment first.
  const split = useMemo(() => {
    if (!emi || !amount) return null;
    let left = amount;
    let pr = 0;
    let int = 0;
    for (const x of detail.items) {
      if (left <= 0) break;
      const i = Math.min(Math.max(x.interest - x.paid_interest, 0), left);
      left -= i;
      const p = Math.min(Math.max(x.principal - x.paid_principal, 0), left);
      left -= p;
      int += i;
      pr += p;
    }
    return { pr, int, over: left > 0 };
  }, [emi, amount, detail.items]);
  async function save() {
    if (!amount || amount <= 0) return setErr("Enter the amount paid");
    setBusy(true);
    try {
      const r = await api.loanRepay({
        loan_id: l.id,
        amount,
        interest: emi ? 0 : (interest ?? 0),
        method,
        paid_on: paidOn,
        reference,
        note: "",
        client_key: key,
      });
      onDone(`${r.receipt_no}: ${formatPaisa(amount)} paid${r.closed ? " — loan closed" : ""}`);
    } catch (e) {
      setErr(toApiError(e).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={`Repay ${l.lender}`} onClose={onClose} width={500}>
      <div className="space-y-3">
        {emi && (
          <div className="flex flex-wrap gap-2">
            {l.overdue_amount > 0 && (
              <Chip onClick={() => setAmount(l.overdue_amount)}>
                All overdue · {formatPaisa(l.overdue_amount)}
              </Chip>
            )}
            {l.next_due_amount > 0 && (
              <Chip onClick={() => setAmount(l.next_due_amount)}>
                Next instalment · {formatPaisa(l.next_due_amount)}
              </Chip>
            )}
          </div>
        )}
        <Field
          label="Amount paid (৳)"
          hint={
            emi
              ? `Still owed on the schedule: ${formatPaisa(allLeft)}`
              : `Outstanding principal: ${formatPaisa(l.outstanding)}`
          }
        >
          {(id) => <MoneyInput key={amount ?? "x"} id={id} value={amount} onChange={setAmount} />}
        </Field>
        {emi ? (
          split && (
            <div
              className={`rounded-lg p-3 text-[12px] ${split.over ? "bg-red-50 text-danger" : "bg-mint/60 text-teal-deep"}`}
            >
              {split.over
                ? "This is more than the schedule still requires. Use Settle early to close the loan."
                : `Applied as ${formatPaisa(split.int)} interest and ${formatPaisa(split.pr)} principal (oldest instalment first).`}
            </div>
          )
        ) : (
          <Field label="Of which interest (৳)" hint="The rest reduces the amount you owe">
            {(id) => <MoneyInput id={id} value={interest} onChange={setInterest} />}
          </Field>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Paid by">
            {(id) => <MethodSelect id={id} value={method} onChange={setMethod} />}
          </Field>
          <Field label="Date">
            {(id) => (
              <Input
                id={id}
                type="date"
                value={paidOn}
                max={todayDhakaIso()}
                onChange={(e) => setPaidOn(e.target.value)}
              />
            )}
          </Field>
        </div>
        <Field label="Reference (cheque / transaction no.)" error={err}>
          {(id) => (
            <Input id={id} value={reference} onChange={(e) => setReference(e.target.value)} />
          )}
        </Field>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" busy={busy} onClick={() => void save()} disabled={!!split?.over}>
          Record repayment
        </Button>
      </div>
    </Modal>
  );
}

function Chip({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-full border border-line bg-surface px-3 py-1 text-[12px] font-semibold text-navy transition-colors hover:border-teal hover:bg-mint/60"
    >
      {children}
    </button>
  );
}

function SettleModal({
  detail,
  onClose,
  onDone,
}: {
  detail: LoanDetail;
  onClose: () => void;
  onDone: (msg: string) => void;
}) {
  const q = useLoad<LoanSettleQuote>(() => api.loanSettleQuote(detail.loan.id), [detail.loan.id]);
  const [method, setMethod] = useState("bank");
  const [paidOn, setPaidOn] = useState(todayDhakaIso());
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [key] = useState(newKey);
  async function save() {
    if (!note.trim()) return setErr("Record the lender's settlement letter or reason");
    setBusy(true);
    try {
      const r = await api.loanSettle({
        loan_id: detail.loan.id,
        method,
        paid_on: paidOn,
        reference,
        note,
        client_key: key,
      });
      onDone(`${r.receipt_no}: loan settled and closed`);
    } catch (e) {
      setErr(toApiError(e).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={`Settle ${detail.loan.lender} early`} onClose={onClose} width={480}>
      {q.data && (
        <dl className="mb-4 space-y-1.5 rounded-lg bg-surface p-4 text-[13px]">
          <Line label="Principal outstanding" value={q.data.principal_outstanding} />
          <Line label="Interest already due" value={q.data.interest_due} />
          <Line label="Future interest waived" value={-q.data.interest_waived} muted />
          <div className="flex justify-between border-t border-line pt-2 text-[15px] font-bold text-navy">
            <dt>Pay to close</dt>
            <dd className="tabular-nums">{formatPaisa(q.data.total)}</dd>
          </div>
        </dl>
      )}
      {q.error && <p className="mb-3 text-[12px] text-danger">{q.error}</p>}
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Paid by">
            {(id) => <MethodSelect id={id} value={method} onChange={setMethod} />}
          </Field>
          <Field label="Date">
            {(id) => (
              <Input
                id={id}
                type="date"
                value={paidOn}
                max={todayDhakaIso()}
                onChange={(e) => setPaidOn(e.target.value)}
              />
            )}
          </Field>
        </div>
        <Field label="Reference">
          {(id) => (
            <Input id={id} value={reference} onChange={(e) => setReference(e.target.value)} />
          )}
        </Field>
        <Field label="Settlement note (required)" error={err}>
          {(id) => (
            <Input
              id={id}
              value={note}
              placeholder="e.g. Bank closure letter no. 4471"
              onChange={(e) => setNote(e.target.value)}
            />
          )}
        </Field>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" busy={busy} disabled={!q.data} onClick={() => void save()}>
          Pay and close loan
        </Button>
      </div>
    </Modal>
  );
}

function Line({ label, value, muted }: { label: string; value: number; muted?: boolean }) {
  return (
    <div className={`flex justify-between ${muted ? "text-ink-2" : ""}`}>
      <dt>{label}</dt>
      <dd className="tabular-nums">{formatPaisa(value)}</dd>
    </div>
  );
}

function ReverseModal({
  paymentId,
  receipt,
  onClose,
  onDone,
}: {
  paymentId: string;
  receipt: string;
  onClose: () => void;
  onDone: (msg: string) => void;
}) {
  const [reason, setReason] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function go() {
    if (!reason.trim()) return setErr("A reason is required");
    setBusy(true);
    try {
      const r = await api.loanPaymentReverse(paymentId, reason);
      onDone(`${receipt} reversed (${r})`);
    } catch (e) {
      setErr(toApiError(e).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={`Reverse ${receipt}`} onClose={onClose} width={420}>
      <p className="mb-3 text-[12px] text-ink-2">
        The payment and its accounting entry are reversed exactly. The original stays visible. A
        closed loan reopens.
      </p>
      <Field label="Reason" error={err}>
        {(id) => <Input id={id} value={reason} onChange={(e) => setReason(e.target.value)} />}
      </Field>
      <div className="mt-4 flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="danger" busy={busy} onClick={() => void go()}>
          Reverse payment
        </Button>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ new loan

function addMonthsIso(iso: string, n: number) {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, last));
  return t.toISOString().slice(0, 10);
}

export function NewLoanModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const today = todayDhakaIso();
  const [kind, setKind] = useState<"bank" | "personal">("bank");
  const [lender, setLender] = useState("");
  const [contact, setContact] = useState("");
  const [accountRef, setAccountRef] = useState("");
  const [purpose, setPurpose] = useState("");
  const [principal, setPrincipal] = useState<number | null>(null);
  const [ratePct, setRatePct] = useState("");
  const [repayment, setRepayment] = useState<"emi" | "flexible">("emi");
  const [term, setTerm] = useState("12");
  const [frequency, setFrequency] = useState<"monthly" | "weekly">("monthly");
  const [takenOn, setTakenOn] = useState(today);
  const [firstDue, setFirstDue] = useState(addMonthsIso(today, 1));
  const [funding, setFunding] = useState<"received" | "opening">("received");
  const [method, setMethod] = useState<"cash" | "bank" | "mobile_wallet">("bank");
  const [fee, setFee] = useState<number | null>(0);
  const [notes, setNotes] = useState("");
  const [preview, setPreview] = useState<LoanPreview | null>(null);
  const [previewErr, setPreviewErr] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [key] = useState(newKey);

  function build(): LoanIn | string {
    const bp = ratePct.trim() === "" ? 0 : percentToBp(ratePct);
    if (bp === null || bp < 0 || bp > 10000)
      return "Interest rate must be a percentage between 0 and 100";
    if (!principal || principal <= 0) return "Enter the amount borrowed";
    const n = parseInt(term, 10);
    if (repayment === "emi" && !(n >= 1 && n <= 360))
      return "Number of instalments must be 1 to 360";
    return {
      kind,
      lender,
      lender_contact: contact,
      account_ref: accountRef,
      purpose,
      principal,
      rate_bp: bp,
      repayment,
      term_count: repayment === "emi" ? n : null,
      frequency: repayment === "emi" ? frequency : null,
      first_due_date: repayment === "emi" ? firstDue : null,
      taken_on: takenOn,
      funding,
      received_method: funding === "received" ? method : null,
      processing_fee: funding === "received" ? (fee ?? 0) : 0,
      notes,
      client_key: key,
    };
  }
  const draft = build();
  const draftKey = JSON.stringify(
    typeof draft === "string" ? draft : { ...draft, lender: draft.lender || "x" },
  );
  useEffect(() => {
    if (typeof draft === "string") return;
    let live = true;
    const t = setTimeout(() => {
      api
        .loanPreview({ ...draft, lender: draft.lender || "Lender" })
        .then((p) => {
          if (!live) return;
          setPreview(p);
          setPreviewErr(null);
        })
        .catch((e) => {
          if (!live) return;
          setPreview(null);
          setPreviewErr(toApiError(e).message);
        });
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey]);

  async function save() {
    const l = build();
    if (typeof l === "string") return setErr(l);
    setBusy(true);
    try {
      onCreated(await api.loanCreate(l));
    } catch (e) {
      setErr(toApiError(e).message);
    } finally {
      setBusy(false);
    }
  }
  const rows = preview?.rows ?? [];
  const shown = showAll ? rows : rows.slice(0, 6);
  return (
    <Modal title="New loan" onClose={onClose} width={920}>
      <div className="grid grid-cols-[1fr_340px] gap-6">
        <div className="space-y-3">
          <Segmented
            value={kind}
            onChange={(v) => {
              setKind(v);
              setRepayment(v === "bank" ? "emi" : "flexible");
            }}
            options={[
              ["bank", "Bank loan"],
              ["personal", "Personal loan"],
            ]}
          />
          <div className="grid grid-cols-2 gap-3">
            <Field label={kind === "bank" ? "Bank" : "Lender"}>
              {(id) => (
                <Input
                  id={id}
                  value={lender}
                  placeholder={kind === "bank" ? "e.g. Sonali Bank PLC" : "Name of the person"}
                  onChange={(e) => setLender(e.target.value)}
                />
              )}
            </Field>
            <Field label={kind === "bank" ? "Branch / officer" : "Phone"}>
              {(id) => (
                <Input id={id} value={contact} onChange={(e) => setContact(e.target.value)} />
              )}
            </Field>
            <Field label="Amount borrowed (৳)">
              {(id) => <MoneyInput id={id} value={principal} onChange={setPrincipal} />}
            </Field>
            <Field label="Interest % per year" hint="Blank or 0 for interest-free">
              {(id) => (
                <Input
                  id={id}
                  value={ratePct}
                  inputMode="decimal"
                  placeholder="e.g. 11"
                  onChange={(e) => setRatePct(e.target.value)}
                />
              )}
            </Field>
            <Field label="Date taken">
              {(id) => (
                <Input
                  id={id}
                  type="date"
                  value={takenOn}
                  max={today}
                  onChange={(e) => setTakenOn(e.target.value)}
                />
              )}
            </Field>
            {kind === "bank" && (
              <Field label="Loan account no.">
                {(id) => (
                  <Input
                    id={id}
                    value={accountRef}
                    onChange={(e) => setAccountRef(e.target.value)}
                  />
                )}
              </Field>
            )}
          </div>
          <Field label="Repayment">
            {(id) => (
              <Select
                id={id}
                value={repayment}
                onChange={(e) => setRepayment(e.target.value as "emi" | "flexible")}
              >
                <option value="emi">Fixed instalments (EMI, reducing balance)</option>
                <option value="flexible">Flexible — repay whenever convenient</option>
              </Select>
            )}
          </Field>
          {repayment === "emi" && (
            <div className="grid grid-cols-3 gap-3">
              <Field label="Instalments">
                {(id) => (
                  <Input
                    id={id}
                    value={term}
                    inputMode="numeric"
                    onChange={(e) => setTerm(e.target.value)}
                  />
                )}
              </Field>
              <Field label="Frequency">
                {(id) => (
                  <Select
                    id={id}
                    value={frequency}
                    onChange={(e) => setFrequency(e.target.value as "monthly" | "weekly")}
                  >
                    <option value="monthly">Monthly</option>
                    <option value="weekly">Weekly</option>
                  </Select>
                )}
              </Field>
              <Field label="First due">
                {(id) => (
                  <Input
                    id={id}
                    type="date"
                    value={firstDue}
                    onChange={(e) => setFirstDue(e.target.value)}
                  />
                )}
              </Field>
            </div>
          )}
          <Field label="Funding">
            {(id) => (
              <Select
                id={id}
                value={funding}
                onChange={(e) => setFunding(e.target.value as "received" | "opening")}
              >
                <option value="received">Money received now</option>
                <option value="opening">Existing loan (taken before using Singer Pro)</option>
              </Select>
            )}
          </Field>
          {funding === "received" && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Received into">
                {(id) => (
                  <Select
                    id={id}
                    value={method}
                    onChange={(e) => setMethod(e.target.value as typeof method)}
                  >
                    <option value="bank">Bank account</option>
                    <option value="cash">Cash in hand</option>
                    <option value="mobile_wallet">Mobile wallet</option>
                  </Select>
                )}
              </Field>
              <Field label="Processing fee (৳)" hint="Deducted or paid at disbursement">
                {(id) => <MoneyInput id={id} value={fee} onChange={setFee} />}
              </Field>
            </div>
          )}
          <Field label="Purpose">
            {(id) => <Input id={id} value={purpose} onChange={(e) => setPurpose(e.target.value)} />}
          </Field>
          <Field label="Notes" error={err}>
            {(id) => <Input id={id} value={notes} onChange={(e) => setNotes(e.target.value)} />}
          </Field>
        </div>

        <aside
          className="self-start rounded-(--radius-card) bg-(image:--gradient-liquid) p-[1px]"
          aria-label="Loan summary"
        >
          <div className="rounded-[11px] bg-surface p-4">
            <p className="text-[11px] font-semibold tracking-wide text-ink-2 uppercase">
              Loan summary
            </p>
            {typeof draft === "string" ? (
              <p className="mt-3 text-[12px] text-ink-2">{draft}.</p>
            ) : previewErr ? (
              <p className="mt-3 text-[12px] text-danger">{previewErr}</p>
            ) : preview ? (
              <>
                {repayment === "emi" ? (
                  <>
                    <p className="metric-display mt-2 text-[26px] font-bold text-navy">
                      {formatPaisa(preview.installment)}
                    </p>
                    <p className="text-[12px] text-ink-2">
                      per {frequency === "weekly" ? "week" : "month"} for {rows.length} instalments
                    </p>
                  </>
                ) : (
                  <p className="mt-2 text-[13px] text-ink-2">
                    Flexible repayment — no fixed instalments.
                  </p>
                )}
                <dl className="mt-4 space-y-1.5 border-t border-line pt-3 text-[13px]">
                  <Line label="Amount borrowed" value={principal ?? 0} />
                  {repayment === "emi" && (
                    <Line label="Total interest" value={preview.total_interest} />
                  )}
                  {repayment === "emi" && (
                    <div className="flex justify-between font-bold text-navy">
                      <dt>Total repayable</dt>
                      <dd className="tabular-nums">{formatPaisa(preview.total_payable)}</dd>
                    </div>
                  )}
                  {funding === "received" && (fee ?? 0) > 0 && (
                    <Line
                      label="Net received after fee"
                      value={(principal ?? 0) - (fee ?? 0)}
                      muted
                    />
                  )}
                </dl>
                {rows.length > 0 && (
                  <div className="mt-4">
                    <table className="w-full text-[11px]">
                      <thead>
                        <tr className="text-left text-ink-2">
                          <th>#</th>
                          <th>Due</th>
                          <th className="num">Principal</th>
                          <th className="num">Interest</th>
                        </tr>
                      </thead>
                      <tbody>
                        {shown.map((r) => (
                          <tr key={r.seq} className="border-t border-line">
                            <td className="py-1 text-ink-2">{r.seq}</td>
                            <td>{r.due_date}</td>
                            <td className="num">{formatPaisa(r.principal)}</td>
                            <td className="num">{formatPaisa(r.interest)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {rows.length > 6 && (
                      <button
                        className="mt-2 text-[12px] font-semibold text-teal-deep"
                        onClick={() => setShowAll((s) => !s)}
                      >
                        {showAll ? "Show fewer" : `Show all ${rows.length}`}
                      </button>
                    )}
                  </div>
                )}
              </>
            ) : (
              <p className="mt-3 text-[12px] text-ink-2">Calculating…</p>
            )}
          </div>
        </aside>
      </div>
      <div className="mt-5 flex justify-end gap-2 border-t border-line pt-4">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" busy={busy} onClick={() => void save()}>
          Save loan
        </Button>
      </div>
    </Modal>
  );
}
