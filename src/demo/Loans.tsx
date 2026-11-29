// Preview-only screen: borrowings of the shop (bank loan, personal loan). Local sample data, not part of the shipped app.
import { useState } from "react";
import { Plus } from "lucide-react";
import { formatPaisa, todayDhakaIso } from "../lib/format";
import { Badge, Card } from "../ui/Card";
import { Button, Field, Input, Modal, Select, useToast } from "../ui/controls";
import { MoneyInput } from "../ui/MoneyInput";

interface Row {
  n: number;
  due: string;
  principal: number;
  interest: number;
  paid: boolean;
}
interface Loan {
  id: string;
  kind: "bank" | "personal";
  lender: string;
  purpose: string;
  principal: number;
  rateBp: number;
  taken: string;
  rows: Row[];
  repayments: { on: string; amount: number; note: string }[];
}

const addMonths = (iso: string, n: number) => {
  const d = new Date(iso);
  d.setMonth(d.getMonth() + n);
  return d.toISOString().slice(0, 10);
};

/** Reducing-balance EMI schedule in whole paisa; the last row absorbs rounding. */
function schedule(principal: number, rateBp: number, months: number, first: string, paidCount: number): Row[] {
  const r = rateBp / 10000 / 12;
  const emi = r === 0 ? principal / months : (principal * r * (1 + r) ** months) / ((1 + r) ** months - 1);
  let bal = principal;
  return Array.from({ length: months }, (_, i) => {
    const interest = Math.round(bal * r);
    const pr = i === months - 1 ? bal : Math.round(emi) - interest;
    bal -= pr;
    return { n: i + 1, due: addMonths(first, i), principal: pr, interest, paid: i < paidCount };
  });
}

const seed = (): Loan[] => [
  {
    id: "L1",
    kind: "bank",
    lender: "Sonali Bank PLC",
    purpose: "Working capital for festival stock",
    principal: 500000000,
    rateBp: 1100,
    taken: addMonths(todayDhakaIso(), -8),
    rows: schedule(500000000, 1100, 24, addMonths(todayDhakaIso(), -7), 7),
    repayments: [],
  },
  {
    id: "L2",
    kind: "bank",
    lender: "Islami Bank Bangladesh",
    purpose: "Showroom renovation",
    principal: 200000000,
    rateBp: 1250,
    taken: addMonths(todayDhakaIso(), -3),
    rows: schedule(200000000, 1250, 12, addMonths(todayDhakaIso(), -2), 2),
    repayments: [],
  },
  {
    id: "L3",
    kind: "personal",
    lender: "Mr. Habib (family loan)",
    purpose: "Short-term stock purchase",
    principal: 50000000,
    rateBp: 0,
    taken: addMonths(todayDhakaIso(), -2),
    rows: [],
    repayments: [{ on: addMonths(todayDhakaIso(), -1), amount: 10000000, note: "First part payment" }],
  },
];

const paidOf = (l: Loan) =>
  l.kind === "bank"
    ? l.rows.filter((r) => r.paid).reduce((s, r) => s + r.principal, 0)
    : l.repayments.reduce((s, r) => s + r.amount, 0);
const outstanding = (l: Loan) => l.principal - paidOf(l);
const interestPaid = (l: Loan) => l.rows.filter((r) => r.paid).reduce((s, r) => s + r.interest, 0);
const nextRow = (l: Loan) => l.rows.find((r) => !r.paid);

export function LoansPage() {
  const toast = useToast();
  const [loans, setLoans] = useState<Loan[]>(seed);
  const [tab, setTab] = useState<"bank" | "personal">("bank");
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [paying, setPaying] = useState<Loan | null>(null);
  const shown = loans.filter((l) => l.kind === tab);
  const detail = loans.find((l) => l.id === open) ?? null;
  const today = todayDhakaIso();

  const totals = {
    borrowed: loans.reduce((s, l) => s + l.principal, 0),
    out: loans.reduce((s, l) => s + outstanding(l), 0),
    interest: loans.reduce((s, l) => s + interestPaid(l), 0),
    next: loans
      .map((l) => ({ l, r: nextRow(l) }))
      .filter((x) => x.r)
      .sort((a, b) => a.r!.due.localeCompare(b.r!.due))[0],
  };

  function payEmi(l: Loan) {
    const r = nextRow(l);
    if (!r) return;
    setLoans((all) =>
      all.map((x) => (x.id === l.id ? { ...x, rows: x.rows.map((y) => (y.n === r.n ? { ...y, paid: true } : y)) } : x)),
    );
    toast("ok", `${l.lender}: EMI ${r.n} of ${formatPaisa(r.principal + r.interest)} recorded`);
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-4 gap-4" data-testid="loan-kpis">
        <Tile label="Total borrowed" value={formatPaisa(totals.borrowed)} hint={`${loans.length} loans`} />
        <Tile label="Outstanding" value={formatPaisa(totals.out)} bad />
        <Tile label="Interest paid so far" value={formatPaisa(totals.interest)} />
        <Tile
          label="Next EMI due"
          value={totals.next ? formatPaisa(totals.next.r!.principal + totals.next.r!.interest) : "—"}
          hint={totals.next ? `${totals.next.l.lender} · ${totals.next.r!.due}` : "No EMI pending"}
        />
      </div>
      <div className="flex items-center gap-2">
        {(["bank", "personal"] as const).map((k) => (
          <button
            key={k}
            onClick={() => setTab(k)}
            className={`rounded-lg px-4 py-2 text-[13px] font-semibold ${tab === k ? "bg-navy text-white" : "border border-line bg-surface text-ink-2"}`}
          >
            {k === "bank" ? "Bank loans" : "Personal loans"}
          </button>
        ))}
        <Button className="ml-auto" variant="primary" onClick={() => setAdding(true)}>
          <Plus size={14} />
          Record a loan taken
        </Button>
      </div>
      <Card>
        <table className="w-full text-[12px]">
          <thead>
            <tr className="text-left text-ink-2">
              <th className="pb-2">Lender</th>
              <th>Taken on</th>
              <th className="num">Principal</th>
              <th className="num">Rate p.a.</th>
              <th className="num">Repaid</th>
              <th className="num">Outstanding</th>
              <th className="pl-3">Next due</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {shown.map((l) => {
              const r = nextRow(l);
              const late = r && r.due < today;
              return (
                <tr key={l.id} className="border-t border-line">
                  <td className="py-2">
                    <b>{l.lender}</b>
                    <div className="text-[11px] text-ink-2">{l.purpose}</div>
                  </td>
                  <td>{l.taken}</td>
                  <td className="num">{formatPaisa(l.principal)}</td>
                  <td className="num">{l.rateBp ? `${l.rateBp / 100}%` : "0% (no interest)"}</td>
                  <td className="num">{formatPaisa(paidOf(l))}</td>
                  <td className="num font-semibold">{formatPaisa(outstanding(l))}</td>
                  <td>
                    {outstanding(l) === 0 ? (
                      <Badge tone="ok">cleared</Badge>
                    ) : r ? (
                      <Badge tone={late ? "bad" : "neutral"}>{r.due}</Badge>
                    ) : (
                      "flexible"
                    )}
                  </td>
                  <td className="space-x-1 text-right whitespace-nowrap">
                    <Button variant="ghost" onClick={() => setOpen(l.id)}>
                      Details
                    </Button>
                    {outstanding(l) > 0 && (
                      <Button variant="primary" onClick={() => (l.kind === "bank" ? payEmi(l) : setPaying(l))}>
                        {l.kind === "bank" ? "Pay next EMI" : "Repay"}
                      </Button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="mt-3 text-[11px] text-ink-2">
          Preview screen with sample data. Bank loans use a reducing-balance EMI schedule; personal loans take
          flexible part payments.
        </p>
      </Card>
      {detail && <DetailModal loan={detail} onClose={() => setOpen(null)} />}
      {adding && (
        <AddModal
          onClose={() => setAdding(false)}
          onAdd={(l) => {
            setLoans((x) => [...x, l]);
            setTab(l.kind);
            setAdding(false);
            toast("ok", `${l.lender}: loan recorded`);
          }}
        />
      )}
      {paying && (
        <RepayModal
          loan={paying}
          onClose={() => setPaying(null)}
          onPay={(amount, note) => {
            setLoans((all) =>
              all.map((x) =>
                x.id === paying.id ? { ...x, repayments: [...x.repayments, { on: today, amount, note }] } : x,
              ),
            );
            setPaying(null);
            toast("ok", `Repayment of ${formatPaisa(amount)} recorded`);
          }}
        />
      )}
    </div>
  );
}

function Tile({ label, value, hint, bad }: { label: string; value: string; hint?: string; bad?: boolean }) {
  return (
    <div className="rounded-(--radius-card) border border-line bg-surface p-4 shadow-card">
      <p className="text-[11px] font-semibold tracking-wide text-ink-2 uppercase">{label}</p>
      <p className={`metric-display mt-1 text-[22px] font-bold ${bad ? "text-danger" : "text-navy"}`}>{value}</p>
      {hint && <p className="mt-0.5 text-[11px] text-ink-2">{hint}</p>}
    </div>
  );
}

function DetailModal({ loan, onClose }: { loan: Loan; onClose: () => void }) {
  const today = todayDhakaIso();
  return (
    <Modal title={loan.lender} onClose={onClose} width={680}>
      <p className="mb-2 text-[12px] text-ink-2">
        {loan.purpose} · taken {loan.taken} · {loan.rateBp ? `${loan.rateBp / 100}% p.a. reducing balance` : "no interest"}
      </p>
      {loan.kind === "bank" ? (
        <table className="w-full text-[12px]">
          <thead>
            <tr className="text-left text-ink-2">
              <th>#</th>
              <th>Due</th>
              <th className="num">Principal</th>
              <th className="num">Interest</th>
              <th className="num">EMI</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {loan.rows.map((r) => (
              <tr key={r.n} className="border-t border-line">
                <td className="py-1">{r.n}</td>
                <td>{r.due}</td>
                <td className="num">{formatPaisa(r.principal)}</td>
                <td className="num">{formatPaisa(r.interest)}</td>
                <td className="num">{formatPaisa(r.principal + r.interest)}</td>
                <td>
                  <Badge tone={r.paid ? "ok" : r.due < today ? "bad" : "neutral"}>
                    {r.paid ? "paid" : r.due < today ? "overdue" : "pending"}
                  </Badge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <table className="w-full text-[12px]">
          <thead>
            <tr className="text-left text-ink-2">
              <th>Date</th>
              <th>Note</th>
              <th className="num">Amount</th>
            </tr>
          </thead>
          <tbody>
            {loan.repayments.map((r, i) => (
              <tr key={i} className="border-t border-line">
                <td className="py-1">{r.on}</td>
                <td>{r.note || "—"}</td>
                <td className="num">{formatPaisa(r.amount)}</td>
              </tr>
            ))}
            {loan.repayments.length === 0 && (
              <tr>
                <td colSpan={3} className="py-2 text-ink-2">
                  No repayments yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      )}
      <div className="mt-4 flex justify-end">
        <Button onClick={onClose}>Close</Button>
      </div>
    </Modal>
  );
}

function AddModal({ onClose, onAdd }: { onClose: () => void; onAdd: (l: Loan) => void }) {
  const [kind, setKind] = useState<"bank" | "personal">("bank");
  const [lender, setLender] = useState("");
  const [purpose, setPurpose] = useState("");
  const [amount, setAmount] = useState<number | null>(null);
  const [rate, setRate] = useState("10");
  const [months, setMonths] = useState("12");
  const [err, setErr] = useState<string | null>(null);
  function save() {
    const bp = Math.round(parseFloat(rate || "0") * 100);
    const m = parseInt(months, 10);
    if (!lender.trim()) return setErr("Enter the lender's name");
    if (!amount || amount <= 0) return setErr("Enter the amount borrowed");
    if (!(bp >= 0 && bp <= 10000)) return setErr("Rate must be between 0 and 100%");
    if (kind === "bank" && !(m >= 1 && m <= 120)) return setErr("Term must be 1 to 120 months");
    const today = todayDhakaIso();
    onAdd({
      id: "L" + Date.now(),
      kind,
      lender: lender.trim(),
      purpose,
      principal: amount,
      rateBp: kind === "bank" ? bp : 0,
      taken: today,
      rows: kind === "bank" ? schedule(amount, bp, m, addMonths(today, 1), 0) : [],
      repayments: [],
    });
  }
  return (
    <Modal title="Record a loan taken" onClose={onClose} width={480}>
      <div className="space-y-3">
        <Field label="Type">
          {(id) => (
            <Select id={id} value={kind} onChange={(e) => setKind(e.target.value as "bank" | "personal")}>
              <option value="bank">Bank loan (EMI schedule)</option>
              <option value="personal">Personal loan (flexible repayment)</option>
            </Select>
          )}
        </Field>
        <Field label="Lender">{(id) => <Input id={id} value={lender} onChange={(e) => setLender(e.target.value)} />}</Field>
        <Field label="Purpose">{(id) => <Input id={id} value={purpose} onChange={(e) => setPurpose(e.target.value)} />}</Field>
        <Field label="Amount borrowed (৳)">{(id) => <MoneyInput id={id} value={amount} onChange={setAmount} />}</Field>
        {kind === "bank" && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Interest % per year">
              {(id) => <Input id={id} value={rate} onChange={(e) => setRate(e.target.value)} />}
            </Field>
            <Field label="Term (months)" error={err}>
              {(id) => <Input id={id} value={months} onChange={(e) => setMonths(e.target.value)} />}
            </Field>
          </div>
        )}
        {kind === "personal" && err && <p className="text-[12px] text-danger">{err}</p>}
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" onClick={save}>
          Save loan
        </Button>
      </div>
    </Modal>
  );
}

function RepayModal({
  loan,
  onClose,
  onPay,
}: {
  loan: Loan;
  onClose: () => void;
  onPay: (amount: number, note: string) => void;
}) {
  const [amount, setAmount] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const left = outstanding(loan);
  return (
    <Modal title={`Repay ${loan.lender}`} onClose={onClose} width={420}>
      <div className="space-y-3">
        <Field label="Amount (৳)" hint={`Outstanding: ${formatPaisa(left)}`} error={err}>
          {(id) => <MoneyInput id={id} value={amount} onChange={setAmount} />}
        </Field>
        <Field label="Note">{(id) => <Input id={id} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="primary"
          onClick={() => {
            if (!amount || amount <= 0) return setErr("Enter an amount");
            if (amount > left) return setErr("More than the outstanding balance");
            onPay(amount, note);
          }}
        >
          Record repayment
        </Button>
      </div>
    </Modal>
  );
}
