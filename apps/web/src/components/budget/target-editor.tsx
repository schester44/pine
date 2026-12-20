import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Target as TargetIcon, Trash2 } from "lucide-react";
import {
  addMonths,
  currentMonth,
  formatDuration,
  ordinal,
  paymentForPayoff,
  projectLoan,
  type TargetSpec,
} from "@pine/budget";
import { getCategoryLoanAction, setTargetAction } from "@/entities/budget/actions";
import { centsToInput, monthLabel, parseMoney } from "@/lib/money";
import { PrefixedMoneyInput, useMoney } from "@/components/budget/demo-mode";
import { cn } from "@/lib/utils";
import { keepValueOnOperator } from "@/lib/money-input";

type Cadence = TargetSpec["cadence"];
type Loan = Awaited<ReturnType<typeof getCategoryLoanAction>>;

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const TABS: Array<{ key: Exclude<Cadence, "DEBT">; label: string }> = [
  { key: "WEEKLY", label: "Weekly" },
  { key: "MONTHLY", label: "Monthly" },
  { key: "YEARLY", label: "Yearly" },
  { key: "CUSTOM", label: "Custom" },
];

const field = "h-9 w-full rounded-lg border border-line bg-surface px-2.5 text-[14px] outline-none transition-shadow focus:border-brand focus:ring-4 focus:ring-brand/15";
const label = "mb-1.5 block text-[12px] font-semibold text-ink-2";

function defaultDue(): string {
  const d = new Date();
  return `${d.getFullYear() + 1}-01-01`;
}

export function TargetEditor({
  categoryId,
  target,
  canEdit,
  onSaved,
  onCancel,
}: {
  categoryId: string;
  target: TargetSpec | null;
  canEdit: boolean;
  onSaved: (t: TargetSpec | null) => void;
  onCancel: () => void;
}) {
  const money = useMoney();
  const [loan, setLoan] = useState<Loan | undefined>(undefined);
  useEffect(() => {
    let live = true;
    getCategoryLoanAction({ data: { categoryId } }).then((l) => live && setLoan(l));
    return () => {
      live = false;
    };
  }, [categoryId]);

  const [chosen, setCadence] = useState<Cadence | null>(target?.cadence ?? null);
  // Loan categories default to the debt form.
  const cadence: Cadence = chosen ?? (loan ? "DEBT" : "MONTHLY");

  const [amount, setAmount] = useState(target ? centsToInput(target.amount) : "");
  const [behavior, setBehavior] = useState<TargetSpec["behavior"]>(target?.behavior ?? "SET_ASIDE");
  const [dayOfWeek, setDayOfWeek] = useState(target?.dayOfWeek ?? 6);
  const [dayOfMonth, setDayOfMonth] = useState<number | null>(target?.dayOfMonth ?? null);
  const [dueDate, setDueDate] = useState(target?.dueDate ?? defaultDue());
  const [every, setEvery] = useState(target?.every ?? 1);
  const [unit, setUnit] = useState<"MONTH" | "YEAR">(target?.unit ?? "MONTH");
  const [repeats, setRepeats] = useState(target?.repeats ?? true);
  const [saving, setSaving] = useState(false);

  const cents = parseMoney(amount);
  const periodWord = cadence === "YEARLY" ? "year" : cadence === "WEEKLY" ? "week" : "month";

  const save = async () => {
    if (!cents || cents <= 0) return toast.error("Enter an amount");
    const spec: TargetSpec = { cadence, behavior, amount: cents, dayOfWeek, dayOfMonth, dueDate, every, unit, repeats };
    setSaving(true);
    try {
      await setTargetAction({ data: { categoryId, target: spec } });
      onSaved(spec);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save target");
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    setSaving(true);
    try {
      await setTargetAction({ data: { categoryId, target: null } });
      onSaved(null);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      {cadence === "DEBT" && loan ? (
        <DebtForm loan={loan} amount={amount} setAmount={setAmount} canEdit={canEdit} onSwitch={() => setCadence("MONTHLY")} />
      ) : (
        <>
          <div className="grid grid-cols-4 gap-1 rounded-xl bg-surface-3 p-1">
            {TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setCadence(t.key)}
                className={cn(
                  "rounded-lg py-1.5 text-[13px] font-semibold transition-colors",
                  cadence === t.key ? "bg-surface text-ink shadow-sm ring-1 ring-line" : "text-ink-3 hover:text-ink",
                )}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div>
            <label className={label}>I need</label>
            <PrefixedMoneyInput
              autoFocus
              inputMode="decimal"
              className={cn(field, "tabular-nums")}
              value={amount}
              onValueChange={setAmount}
              onFocus={(e) => e.currentTarget.select()}
              onKeyDown={(e) => {
                keepValueOnOperator(e, setAmount);
                if (e.key === "Enter") save();
              }}
              placeholder="0.00"
            />
          </div>

          {cadence === "WEEKLY" && (
            <div>
              <label className={label}>Every</label>
              <select className={field} value={dayOfWeek} onChange={(e) => setDayOfWeek(Number(e.target.value))}>
                {DAYS.map((d, i) => (
                  <option key={d} value={i}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
          )}

          {cadence === "MONTHLY" && (
            <div>
              <label className={label}>By</label>
              <select
                className={field}
                value={dayOfMonth ?? 0}
                onChange={(e) => setDayOfMonth(Number(e.target.value) || null)}
              >
                <option value={0}>Last day of the month</option>
                {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                  <option key={d} value={d}>
                    The {ordinal(d)}
                  </option>
                ))}
              </select>
            </div>
          )}

          {(cadence === "YEARLY" || cadence === "CUSTOM") && (
            <div>
              <label className={label}>By</label>
              <input type="date" className={field} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </div>
          )}

          {cadence === "CUSTOM" && (
            <div className="space-y-2">
              <label className="flex items-center gap-2 text-[13px] font-medium">
                <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={repeats} onChange={(e) => setRepeats(e.target.checked)} />
                Repeats
              </label>
              {repeats && (
                <div className="flex items-center gap-2">
                  <span className="text-[13px] text-ink-2">Every</span>
                  <input
                    type="number"
                    min={1}
                    className={cn(field, "w-16")}
                    value={every}
                    onChange={(e) => setEvery(Math.max(1, Number(e.target.value) || 1))}
                  />
                  <select className={cn(field, "w-28")} value={unit} onChange={(e) => setUnit(e.target.value as "MONTH" | "YEAR")}>
                    <option value="MONTH">{every === 1 ? "month" : "months"}</option>
                    <option value="YEAR">{every === 1 ? "year" : "years"}</option>
                  </select>
                </div>
              )}
            </div>
          )}

          {(cadence !== "CUSTOM" || repeats) && (
            <div>
              <label className={label}>Next {periodWord} I want to</label>
              <select className={field} value={behavior} onChange={(e) => setBehavior(e.target.value as TargetSpec["behavior"])}>
                <option value="SET_ASIDE">
                  Set aside another {money(cents ?? 0)}
                  {cadence === "WEEKLY" ? "/week" : ""}
                </option>
                <option value="REFILL">Refill up to {money(cents ?? 0)}</option>
              </select>
            </div>
          )}
        </>
      )}

      {canEdit && (
        <div className="flex items-center gap-2 pt-1">
          {target && (
            <button
              type="button"
              onClick={remove}
              disabled={saving}
              className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[13px] font-semibold text-neg hover:bg-neg-soft"
            >
              <Trash2 className="size-4" /> Delete
            </button>
          )}
          <div className="ml-auto flex gap-2">
            <button type="button" onClick={onCancel} className="rounded-lg px-3 py-1.5 text-[13px] font-semibold text-ink-2 hover:bg-surface-3">
              Cancel
            </button>
            <button
              type="button"
              onClick={save}
              disabled={saving}
              className="rounded-lg bg-brand px-3.5 py-1.5 text-[13px] font-bold text-brand-ink transition-[filter] hover:brightness-110 disabled:opacity-60"
            >
              Save target
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function DebtForm({
  loan,
  amount,
  setAmount,
  canEdit,
  onSwitch,
}: {
  loan: NonNullable<Loan>;
  amount: string;
  setAmount: (v: string) => void;
  canEdit: boolean;
  onSwitch: () => void;
}) {
  const money = useMoney();
  void canEdit;
  const owed = Math.max(0, -loan.balance);
  const term = loan.term ?? { effectiveMonth: currentMonth(), interestRate: 0, escrow: 0, minimumPayment: 0 };
  const ratePct = term.interestRate / 1000;
  const payment = parseMoney(amount) ?? 0;
  const start = addMonths(currentMonth(), 1);
  const proj = projectLoan(owed, term, payment, start);
  const p = { ...proj, totalPaid: owed + proj.totalInterest };

  const setPayoff = (month: string) => {
    const [y, m] = month.split("-").map(Number) as [number, number];
    const [sy, sm] = start.split("-").map(Number) as [number, number];
    const n = (y - sy) * 12 + (m - sm) + 1;
    if (n > 0) setAmount(centsToInput(paymentForPayoff(owed, Math.round(term.interestRate / 10), n) + term.escrow));
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-[12px] font-semibold uppercase tracking-[0.08em] text-ink-3">Debt payment</div>
          <div className="text-[13px] text-ink-2">
            Paying off <span className="font-semibold text-ink">{loan.name}</span>
          </div>
        </div>
        <button type="button" onClick={onSwitch} className="text-[12px] font-semibold text-brand hover:underline">
          Use a regular target
        </button>
      </div>

      <div className="grid grid-cols-2 overflow-hidden rounded-xl ring-1 ring-line">
        <Stat value={Number.isFinite(p.totalInterest) ? money(p.totalInterest) : "—"} label="Interest remaining" />
        <Stat value={formatDuration(p.months)} label="Time remaining" className="border-l border-line" />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={label}>Monthly payment</label>
          <PrefixedMoneyInput autoFocus inputMode="decimal" className={cn(field, "tabular-nums")} value={amount} onValueChange={setAmount} placeholder="0.00" />
        </div>
        <div>
          <label className={label}>Payoff date</label>
          <select className={field} value={p.payoffMonth ?? ""} onChange={(e) => setPayoff(e.target.value)}>
            {!p.payoffMonth && <option value="">—</option>}
            {Array.from({ length: 360 }, (_, i) => addMonths(start, i)).map((m) => (
              <option key={m} value={m}>
                {monthLabel(m).replace(/(\w{3})\w*/, "$1")}
              </option>
            ))}
          </select>
        </div>
      </div>

      <p className="text-[12px] text-ink-3">
        {ratePct}% APR{term.escrow ? ` · ${money(term.escrow)} escrow` : ""}
        {term.minimumPayment ? ` · ${money(term.minimumPayment)} minimum` : ""}. Change these on the loan's page.
      </p>

      <div className="space-y-1.5 border-t border-line pt-3 text-[13px]">
        <Row label="Balance owed" value={money(owed)} />
        <Row label="Remaining to pay" value={Number.isFinite(p.totalPaid) ? money(p.totalPaid) : "—"} strong />
        <Row label="Principal" value={money(owed)} indent />
        <Row label={`Interest (${ratePct}%)`} value={Number.isFinite(p.totalInterest) ? money(p.totalInterest) : "—"} indent />
        {!Number.isFinite(p.months) && payment > 0 && (
          <p className="rounded-lg bg-neg-soft px-2.5 py-2 text-[12px] font-medium text-neg-soft-ink">
            This payment doesn't cover the monthly interest, so the balance never goes down.
          </p>
        )}
      </div>
    </div>
  );
}

function Stat({ value, label, className }: { value: string; label: string; className?: string }) {
  return (
    <div className={cn("bg-surface-2 px-3 py-3 text-center", className)}>
      <div className="text-[16px] font-bold tabular-nums">{value}</div>
      <div className="text-[12px] text-ink-3">{label}</div>
    </div>
  );
}

function Row({ label, value, strong, indent }: { label: string; value: string; strong?: boolean; indent?: boolean }) {
  return (
    <div className={cn("flex justify-between", indent && "pl-3 text-ink-3")}>
      <span className={cn(!indent && "text-ink-2")}>{label}</span>
      <span className={cn("tabular-nums", strong ? "font-bold" : "font-semibold")}>{value}</span>
    </div>
  );
}

export function TargetHeaderIcon() {
  return <TargetIcon className="size-4 text-brand" />;
}
