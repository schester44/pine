import { Link, useRouter } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { ArrowLeftRight, Check, ChevronDown, ChevronRight, Landmark, Pencil, Percent, ShieldCheck } from "lucide-react";
import { currentMonth, describeTarget, type TargetSpec } from "@pine/budget";
import { getLoanAction, setLoanCategoryAction, setLoanTermsAction } from "@/entities/budget/actions";
import { centsToInput, money, monthLabel, parseMoney } from "@/lib/money";
import { MoneyChart, MoneyText, PrefixedMoneyInput, useMoney } from "@/components/budget/demo-mode";
import { keepValueOnOperator } from "@/lib/money-input";
import { cn } from "@/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { HistoryControls } from "@/components/budget/history-controls";

type Loan = Awaited<ReturnType<typeof getLoanAction>>;

const shortMonth = (m: string) => monthLabel(m).replace(/(\w{3})\w*/, "$1");
const pct = (rate: number) => `${(rate / 1000).toLocaleString("en-US", { maximumFractionDigits: 3 })}%`;

export function LoanView({ loan }: { loan: Loan }) {
  const money = useMoney();
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex flex-wrap items-center gap-x-10 gap-y-3 border-b border-line px-6 py-5">
        <div className="min-w-0">
          <h1 className="page-title truncate">{loan.account.name}</h1>
          <div className="mt-0.5 flex items-center gap-1.5 text-[13px] text-ink-3">
            <Landmark className="size-3.5" /> Loan · tracking account
          </div>
        </div>
        <Stat label="Remaining balance" value={money(loan.owed)} strong />
        <Stat label="Interest rate" value={loan.term ? pct(loan.term.interestRate) : "—"} />
        <Stat label="Minimum payment" value={loan.term?.minimumPayment ? money(loan.term.minimumPayment) : "—"} />
        <Stat label="Payoff date" value={loan.payoffMonth ? shortMonth(loan.payoffMonth) : "—"} />
        <div className="ml-auto flex items-center gap-1">
          <HistoryControls budgetId={loan.account.budgetId} canEdit={loan.canEdit} />
          {loan.canEdit && <TermsEditor loan={loan} />}
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto bg-surface-2/40">
        <div className="mx-auto max-w-5xl space-y-5 px-6 py-6">
          {!loan.term && loan.canEdit && (
            <div className="flex items-center gap-3 rounded-2xl border border-line bg-surface px-5 py-4">
              <Percent className="size-5 text-brand" />
              <div className="flex-1 text-[14px]">
                <div className="font-semibold">Add this loan's interest rate</div>
                <div className="text-ink-3">Pine uses it to track interest, show your real balance, and project your payoff date.</div>
              </div>
              <TermsEditor loan={loan} trigger="button" />
            </div>
          )}
          <ProgressCard loan={loan} />
          <PairedCategoryCard loan={loan} />
          <ActivityCard loan={loan} />
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div>
      <div className={cn("tabular-nums tracking-tight", strong ? "figure-md" : "text-[17px] font-medium text-ink-2")}>
        {value}
      </div>
      <div className="text-[12px] font-medium text-ink-3">{label}</div>
    </div>
  );
}

function Card({ title, children, right }: { title: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <section className="overflow-hidden rounded-2xl border border-line bg-surface">
      <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
        <h2 className="text-[15px] font-bold">{title}</h2>
        {right}
      </div>
      <div className="px-5 py-4">{children}</div>
    </section>
  );
}

// ─── Progress chart ─────────────────────────────────────────────────────────

function ProgressCard({ loan }: { loan: Loan }) {
  const money = useMoney();
  const remainingPct = loan.original > 0 ? (loan.owed / loan.original) * 100 : 0;
  return (
    <Card title="Your loan's progress">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-[13px] text-ink-3">Balance remaining</div>
          <div className="figure-lg tabular-nums">
            {money(loan.owed).replace(/\.\d\d$/, "")}
            {loan.original > 0 && <span className="ml-2 text-[15px] font-semibold text-ink-3">({remainingPct.toFixed(1)}%)</span>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-4 text-[12px] text-ink-3">
          <Legend className="bg-brand" label="Past balance" />
          <Legend dashed className="border-ink-3" label="Minimum payment" />
          {loan.projections.current.length > 0 && <Legend dashed className="border-warn" label="Current target" />}
        </div>
      </div>
      <MoneyChart><Chart loan={loan} /></MoneyChart>
      {loan.comparison && (
        <p className="mt-4 rounded-xl bg-warn/15 px-4 py-3 text-center text-[14px] font-medium text-ink"><MoneyText>{loan.comparison}</MoneyText></p>
      )}
    </Card>
  );
}

function Legend({ label, className, dashed }: { label: string; className: string; dashed?: boolean }) {
  return (
    <span className="flex items-center gap-1.5">
      {dashed ? <span className={cn("w-4 border-t-2 border-dashed", className)} /> : <span className={cn("h-0.5 w-4 rounded", className)} />}
      {label}
    </span>
  );
}

function Chart({ loan }: { loan: Loan }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 900;
  const H = 260;
  const pad = { l: 56, r: 12, t: 12, b: 28 };
  const past = loan.history;
  const min = loan.projections.minimum;
  const cur = loan.projections.current;
  const all = useMemo(() => [...past, ...min, ...cur], [past, min, cur]);
  if (past.length === 0) return <div className="py-16 text-center text-[13px] text-ink-3">No activity yet.</div>;

  const months = [...new Set(all.map((p) => p.month))].sort();
  const idx = new Map(months.map((m, i) => [m, i]));
  const maxOwed = Math.max(1, ...all.map((p) => -p.balance));
  const step = niceStep(maxOwed / 4);
  const top = Math.ceil(maxOwed / step) * step;
  const x = (m: string) => pad.l + ((idx.get(m) ?? 0) / Math.max(1, months.length - 1)) * (W - pad.l - pad.r);
  const y = (b: number) => pad.t + (1 - -b / top) * (H - pad.t - pad.b);
  const line = (pts: Array<{ month: string; balance: number }>) => pts.map((p, i) => `${i ? "L" : "M"}${x(p.month).toFixed(1)},${y(p.balance).toFixed(1)}`).join("");
  const today = past.at(-1)!;
  const join = (pts: typeof min) => (pts.length ? [today, ...pts] : []);
  const area = `${line(past)}L${x(today.month)},${y(0)}L${x(past[0]!.month)},${y(0)}Z`;
  const years = months.filter((m) => m.endsWith("-01"));
  const yearEvery = Math.max(1, Math.ceil(years.length / 8));
  const h = hover !== null ? all.find((p) => p.month === months[hover]) : null;
  const hp = hover !== null ? past.find((p) => p.month === months[hover]) ?? min.find((p) => p.month === months[hover]) : null;

  return (
    <div className="relative mt-4">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full"
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const px = ((e.clientX - r.left) / r.width) * W;
          const i = Math.round(((px - pad.l) / (W - pad.l - pad.r)) * (months.length - 1));
          setHover(Math.max(0, Math.min(months.length - 1, i)));
        }}
      >
        {Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step).map((v) => (
          <g key={v}>
            <line x1={pad.l} x2={W - pad.r} y1={y(-v)} y2={y(-v)} className="stroke-line" strokeDasharray="2 4" />
            <text x={pad.l - 8} y={y(-v) + 4} textAnchor="end" className="fill-ink-3 text-[11px]">
              ${v >= 1000 ? `${Math.round(v / 100000)}K` : Math.round(v / 100)}
            </text>
          </g>
        ))}
        {years.map((m, i) =>
          i % yearEvery ? null : (
            <text key={m} x={x(m)} y={H - 6} textAnchor="middle" className="fill-ink-3 text-[11px]">
              {m.slice(0, 4)}
            </text>
          ),
        )}
        <path d={area} className="fill-brand/12" />
        <path d={line(past)} className="fill-none stroke-brand" strokeWidth={2.5} strokeLinejoin="round" />
        {min.length > 0 && <path d={line(join(min))} className="fill-none stroke-ink-3" strokeWidth={2} strokeDasharray="6 5" />}
        {cur.length > 0 && <path d={line(join(cur))} className="fill-none stroke-warn" strokeWidth={2} strokeDasharray="6 5" />}
        <circle cx={x(today.month)} cy={y(today.balance)} r={5} className="fill-surface stroke-brand" strokeWidth={2.5} />
        {h && <line x1={x(h.month)} x2={x(h.month)} y1={pad.t} y2={H - pad.b} className="stroke-ink-3/50" />}
      </svg>
      {hover !== null && hp && (
        <div
          className="pointer-events-none absolute top-2 rounded-lg bg-ink px-2.5 py-1.5 text-[12px] text-page shadow-lg"
          style={{ left: `${(x(months[hover]!) / W) * 100}%`, transform: "translateX(-50%)" }}
        >
          <div className="opacity-70">{shortMonth(months[hover]!)}</div>
          <div className="font-bold tabular-nums">{money(-hp.balance)}</div>
        </div>
      )}
    </div>
  );
}

function niceStep(raw: number) {
  const p = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1))));
  for (const m of [1, 2, 2.5, 4, 5, 10]) if (m * p >= raw) return m * p;
  return 10 * p;
}

// ─── Paired category ────────────────────────────────────────────────────────

function PairedCategoryCard({ loan }: { loan: Loan }) {
  const money = useMoney();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const pair = async (categoryId: string | null) => {
    setOpen(false);
    try {
      await setLoanCategoryAction({ data: { accountId: loan.account.id, categoryId } });
      await router.invalidate();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to pair category");
    }
  };
  const target = loan.paired?.target as TargetSpec | null | undefined;

  const picker = (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className="text-[13px] font-semibold text-brand hover:underline">
        {loan.paired ? "Change" : "Pair a category"}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-0">
        <div className="border-b border-line p-2">
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a category" className="h-8 w-full rounded-md bg-surface-2 px-2 text-[13px] outline-none ring-1 ring-line focus:ring-brand" />
        </div>
        <div className="max-h-72 overflow-y-auto p-1">
          {loan.categories
            .filter((c) => !q || `${c.groupName} ${c.name}`.toLowerCase().includes(q.toLowerCase()))
            .map((c) => (
              <button key={c.id} onClick={() => pair(c.id)} className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] hover:bg-surface-3">
                <span className="text-ink-3">{c.groupName}:</span>
                <span className="flex-1 truncate">{c.name}</span>
                {loan.paired?.id === c.id && <Check className="size-4 text-brand" />}
              </button>
            ))}
        </div>
        {loan.paired && (
          <div className="border-t border-line p-1">
            <button onClick={() => pair(null)} className="flex h-8 w-full items-center rounded-md px-2 text-left text-[13px] text-neg hover:bg-neg-soft">
              Unpair {loan.paired.name}
            </button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );

  return (
    <Card title="Paired plan category" right={loan.canEdit ? picker : undefined}>
      {loan.paired ? (
        <div className="grid grid-cols-2 gap-4 text-[14px] sm:grid-cols-4">
          <div>
            <div className="text-[12px] text-ink-3">Category</div>
            <Link to="/b/$budgetId" params={{ budgetId: loan.account.budgetId }} className="font-semibold text-brand hover:underline">
              {loan.paired.groupName}: {loan.paired.name}
            </Link>
          </div>
          <div>
            <div className="text-[12px] text-ink-3">Target</div>
            <div className="font-semibold tabular-nums">{target ? money(target.amount) : "None"}</div>
          </div>
          <div className="sm:col-span-2">
            <div className="text-[12px] text-ink-3">Plan</div>
            <div className="font-medium">{target ? describeTarget(target, money) : "Set a Debt target on the category to plan payments."}</div>
          </div>
        </div>
      ) : (
        <p className="text-[14px] text-ink-3">
          Pair the category you budget this loan's payments in (for example Bills: Mortgage). Its target then drives the
          payoff projection above.
        </p>
      )}
    </Card>
  );
}

// ─── Activity ───────────────────────────────────────────────────────────────

function ActivityCard({ loan }: { loan: Loan }) {
  const money = useMoney();
  const thisYear = currentMonth().slice(0, 4);
  const [open, setOpen] = useState<Set<string>>(() => new Set(loan.months.slice(0, 1).map((m) => m.month)));
  const [years, setYears] = useState<Set<string>>(() => new Set([thisYear]));
  const byYear = new Map<string, Loan["months"]>();
  for (const m of loan.months) {
    const y = m.month.slice(0, 4);
    byYear.set(y, [...(byYear.get(y) ?? []), m]);
  }
  const toggle = (set: Set<string>, key: string) => {
    const next = new Set(set);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  };

  return (
    <section>
      <h2 className="mb-3 px-1 text-[18px] font-extrabold tracking-tight">Account activity</h2>
      <div className="space-y-2">
        {[...byYear.entries()].map(([year, months]) =>
          years.has(year) ? (
            months.map((m) => {
              const isOpen = open.has(m.month);
              return (
                <div key={m.month} className="overflow-hidden rounded-2xl border border-line bg-surface">
                  <button onClick={() => setOpen(toggle(open, m.month))} className="flex w-full items-center gap-2 px-5 py-3.5 text-left hover:bg-surface-2/60">
                    <span className="text-[14px] font-bold">{monthLabel(m.month)}</span>
                    {isOpen ? <ChevronDown className="size-4 text-ink-3" /> : <ChevronRight className="size-4 text-ink-3" />}
                    <span className="ml-auto text-[14px] font-semibold tabular-nums">{money(m.balance)}</span>
                  </button>
                  {isOpen && (
                    <div className="border-t border-line">
                      {m.lines.map((l) => (
                        <div key={l.id} className="flex items-center gap-3 border-b border-line/60 px-5 py-3 last:border-b-0">
                          <LineIcon kind={l.kind} />
                          <div className="min-w-0 flex-1">
                            <div className="text-[14px] font-semibold">{l.label}</div>
                            <div className="flex items-center gap-1 truncate text-[12px] text-ink-3">
                              {l.kind === "PAYMENT" && <ArrowLeftRight className="size-3" />}
                              {l.kind === "PAYMENT" ? `${money(l.amount)} ${l.detail} on ${dayLabel(l.date)}` : `${l.detail} · ${dayLabel(l.date)}`}
                            </div>
                          </div>
                          <span className={cn("text-[14px] font-semibold tabular-nums", l.amount > 0 ? "text-brand" : "text-ink-2")}>
                            {l.amount > 0 ? money(l.amount) : `−${money(-l.amount)}`}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          ) : (
            <button
              key={year}
              onClick={() => setYears(toggle(years, year))}
              className="flex w-full items-center gap-3 py-2 text-[13px] font-semibold text-ink-3 hover:text-ink"
            >
              <span className="h-px flex-1 bg-line" />
              {year} <ChevronRight className="size-4" />
              <span className="h-px flex-1 bg-line" />
            </button>
          ),
        )}
      </div>
    </section>
  );
}

function LineIcon({ kind }: { kind: string }) {
  if (kind === "PAYMENT")
    return (
      <span className="flex size-7 items-center justify-center rounded-full bg-brand text-brand-ink">
        <Check className="size-4" strokeWidth={3} />
      </span>
    );
  if (kind === "INTEREST")
    return (
      <span className="flex size-7 items-center justify-center rounded-full bg-surface-3 text-ink-2">
        <Percent className="size-3.5" />
      </span>
    );
  if (kind === "ESCROW")
    return (
      <span className="flex size-7 items-center justify-center rounded-full bg-surface-3 text-ink-2">
        <ShieldCheck className="size-3.5" />
      </span>
    );
  return <span className="flex size-7 items-center justify-center rounded-full bg-surface-3 text-ink-3">·</span>;
}

const dayLabel = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });

// ─── Terms editor ───────────────────────────────────────────────────────────

function TermsEditor({ loan, trigger = "icon" }: { loan: Loan; trigger?: "icon" | "button" }) {
  const money = useMoney();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const t = loan.term;
  const [rate, setRate] = useState(t ? String(t.interestRate / 1000) : "");
  const [minimum, setMinimum] = useState(t?.minimumPayment ? centsToInput(t.minimumPayment) : loan.lastPaymentAmount ? centsToInput(loan.lastPaymentAmount) : "");
  const [escrow, setEscrow] = useState(t?.escrow ? centsToInput(t.escrow) : "");
  const [original, setOriginal] = useState(loan.original ? centsToInput(loan.original) : "");
  const [from, setFrom] = useState(t ? (loan.terms.length ? loan.terms[0]!.effectiveMonth : currentMonth()) : (loan.history[0]?.month ?? currentMonth()));
  const [mode, setMode] = useState<"fix" | "change">("fix");

  const save = async () => {
    const r = Number(rate);
    const min = parseMoney(minimum);
    const esc = parseMoney(escrow || "0");
    const orig = original ? parseMoney(original) : null;
    if (!Number.isFinite(r) || r < 0 || min === null || esc === null) return toast.error("Check the numbers");
    try {
      await setLoanTermsAction({
        data: {
          accountId: loan.account.id,
          effectiveMonth: mode === "change" ? from : (loan.terms.at(-1)?.effectiveMonth ?? from),
          interestRate: Math.round(r * 1000),
          escrow: esc,
          minimumPayment: min,
          originalAmount: orig,
        },
      });
      setOpen(false);
      await router.invalidate();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save");
    }
  };

  const field = "h-9 w-full rounded-lg border border-line bg-surface px-2.5 text-[14px] tabular-nums outline-none focus:border-brand focus:ring-4 focus:ring-brand/15";
  const lbl = "mb-1 block text-[12px] font-semibold text-ink-2";
  const months = loan.history.map((h) => h.month);
  const moneyInput = (value: string, set: (v: string) => void) => (
    <PrefixedMoneyInput inputMode="decimal" className={field} value={value} onValueChange={set} onFocus={(e) => e.currentTarget.select()} onKeyDown={(e) => keepValueOnOperator(e, set)} />
  );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        className={
          trigger === "icon"
            ? "flex size-8 items-center justify-center rounded-lg text-ink-3 hover:bg-surface-3 hover:text-ink"
            : "rounded-lg bg-brand px-3 py-1.5 text-[13px] font-bold text-brand-ink hover:brightness-110"
        }
        aria-label="Edit loan details"
      >
        {trigger === "icon" ? <Pencil className="size-4" /> : "Add details"}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-4">
        <div className="text-[15px] font-bold">Loan details</div>
        {loan.terms.length > 0 && (
          <div className="mt-3 grid grid-cols-2 gap-1 rounded-lg bg-surface-3 p-1">
            {(["fix", "change"] as const).map((m) => (
              <button
                key={m}
                onClick={() => setMode(m)}
                className={cn("rounded-md py-1 text-[12px] font-semibold", mode === m ? "bg-surface text-ink shadow-sm" : "text-ink-3")}
              >
                {m === "fix" ? "Edit current" : "Changed on a date"}
              </button>
            ))}
          </div>
        )}
        <div className="mt-3 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={lbl}>Interest rate</label>
              <div className="relative">
                <input inputMode="decimal" className={cn(field, "pr-7")} value={rate} onChange={(e) => setRate(e.target.value)} placeholder="2.875" autoFocus />
                <span className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-[14px] text-ink-3">%</span>
              </div>
            </div>
            <div>
              <label className={lbl}>Minimum payment</label>
              {moneyInput(minimum, setMinimum)}
            </div>
          </div>
          <div>
            <label className={lbl}>Escrow per payment</label>
            {moneyInput(escrow, setEscrow)}
            <p className="mt-1 text-[11px] text-ink-3">Taxes and insurance your lender holds. It's part of the payment but doesn't lower the balance.</p>
          </div>
          {(mode === "change" || loan.terms.length === 0) && (
            <div>
              <label className={lbl}>{loan.terms.length === 0 ? "Applies from" : "Starting"}</label>
              <select className={field} value={from} onChange={(e) => setFrom(e.target.value)}>
                {[...months, currentMonth()].filter((m, i, a) => a.indexOf(m) === i).map((m) => (
                  <option key={m} value={m}>
                    {monthLabel(m)}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label className={lbl}>Original loan amount</label>
            {moneyInput(original, setOriginal)}
          </div>
          {loan.terms.length > 1 && (
            <div className="overflow-x-auto rounded-lg border border-line bg-surface-2 px-2.5">
              <table className="w-full whitespace-nowrap text-right text-[11px] tabular-nums">
                <caption className="pt-2 text-left text-[12px] font-semibold text-ink">Terms history</caption>
                <thead className="border-b border-line text-ink-3">
                  <tr>
                    <th scope="col" className="py-1.5 text-left font-medium">Effective</th>
                    <th scope="col" className="pl-2 font-medium">Rate</th>
                    <th scope="col" className="pl-2 font-medium">Min. payment</th>
                    <th scope="col" className="pl-2 font-medium">Escrow</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line text-[12px] text-ink-2">
                  {loan.terms.map((x) => (
                    <tr key={x.effectiveMonth}>
                      <th scope="row" className="py-1.5 text-left font-medium">{shortMonth(x.effectiveMonth)}</th>
                      <td className="pl-2">{pct(x.interestRate)}</td>
                      <td className="pl-2">{money(x.minimumPayment)}</td>
                      <td className="pl-2">{x.escrow ? money(x.escrow) : <span className="text-ink-3">—</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <button onClick={() => setOpen(false)} className="rounded-lg px-3 py-1.5 text-[13px] font-semibold text-ink-2 hover:bg-surface-3">
            Cancel
          </button>
          <button onClick={save} className="rounded-lg bg-brand px-3.5 py-1.5 text-[13px] font-bold text-brand-ink hover:brightness-110">
            Save
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
