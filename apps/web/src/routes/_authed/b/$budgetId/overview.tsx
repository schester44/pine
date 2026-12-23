// Overview: the accounts dashboard. Things to do first, then net worth over time, every open
// account grouped by kind (balance, sparkline and change over the chosen range), and on the side
// the assets/liabilities split and this month's spending pace. Data: getOverview (investments.ts).
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo } from "react";
import {
  AlertTriangle,
  Banknote,
  Building2,
  ChartCandlestick,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CreditCard,
  Home,
  Inbox,
  Landmark,
  PiggyBank,
  Wallet,
} from "lucide-react";
import { getOverviewAction } from "@/entities/budget/actions";
import { Amount, useDemoMode, useMoney } from "@/components/budget/demo-mode";
import { Gain, RangePicker, sliceRange, ValueChart, type Range } from "@/components/investments/investment-parts";
import { SpendingPaceCard } from "@/components/overview/spending-pace-card";
import { EmergencyFundCard } from "@/components/overview/emergency-fund-card";
import { useSavedFilters } from "@/components/reports/shared";
import { ACCOUNT_TYPE_LABELS, monthLabel } from "@/lib/money";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authed/b/$budgetId/overview")({
  loader: ({ params }) => getOverviewAction({ data: { budgetId: params.budgetId } }),
  component: OverviewPage,
});

type Data = Awaited<ReturnType<typeof getOverviewAction>>;
type Kind = keyof Data["groups"];
type Account = Data["groups"][Kind][number];

const GROUPS: Array<{ key: Kind; label: string; color: string }> = [
  { key: "cash", label: "Cash", color: "var(--accent)" },
  { key: "investments", label: "Investments", color: "#38bdf8" },
  { key: "property", label: "Property & other", color: "#a78bfa" },
  { key: "credit", label: "Credit cards", color: "var(--neg)" },
  { key: "loans", label: "Loans", color: "var(--warn)" },
];

const RANGE_TEXT: Record<Range, string> = { "1m": "1 month", "3m": "3 month", ytd: "year to date", "1y": "1 year", all: "1 year" };

type Saved = { range: Range; collapsed: Kind[] };

function OverviewPage() {
  const data = Route.useLoaderData();
  const { budgetId } = Route.useParams();
  const [saved, save] = useSavedFilters<Saved>(`pine:overview:${budgetId}`);
  const range = saved.range ?? "1m";
  const collapsed = new Set(saved.collapsed ?? []);
  const toggle = (k: Kind) => save({ collapsed: collapsed.has(k) ? [...collapsed].filter((x) => x !== k) : [...collapsed, k] });

  // Per-account histories cover the last 366 days, aligned with the end of netWorthHistory.
  const yearDates = useMemo(() => data.netWorthHistory.slice(-366), [data.netWorthHistory]);
  const startIdx = yearDates.length - sliceRange(yearDates, range === "all" ? "1y" : range).length;
  const points = sliceRange(data.netWorthHistory, range);
  const netWorth = data.netWorthHistory.at(-1)?.value ?? 0;
  const nwChange = points.length > 1 ? netWorth - points[0]!.value : null;

  return (
    <div>
      <div className="mx-auto max-w-[1400px] space-y-4 px-3 py-4 sm:space-y-5 sm:px-6 sm:py-6">
        <h1 className="px-1 text-[26px] font-semibold tracking-tight sm:px-0 sm:text-[32px]">Overview</h1>

        <TodoList todos={data.todos} budgetId={budgetId} />

        <section className="card px-4 py-4 sm:px-6 sm:py-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-3">Net worth</div>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-3">
                <Amount cents={netWorth} className="text-[30px] font-extrabold tabular-nums tracking-tight" />
                {nwChange !== null && (
                  <span className="text-[14px] font-semibold">
                    <Gain value={nwChange} base={Math.abs(points[0]!.value)} />
                    <span className="ml-1.5 font-normal text-ink-3">{range === "all" ? "all time" : RANGE_TEXT[range]} change</span>
                  </span>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Link to="/b/$budgetId/reports/net-worth" params={{ budgetId }} className="whitespace-nowrap text-[13px] font-medium text-ink-2 hover:text-ink">
                Report →
              </Link>
              <RangePicker value={range} onChange={(r) => save({ range: r })} />
            </div>
          </div>
          <div className="mt-4">
            <ValueChart points={points} height={220} variant="gradient" />
          </div>
        </section>

        <div className="grid gap-4 sm:gap-5 lg:grid-cols-[minmax(0,1fr)_360px] 2xl:grid-cols-[minmax(0,1fr)_420px]">
          <div className="space-y-4">
            {GROUPS.filter((g) => data.groups[g.key].length > 0).map((g) => (
              <GroupCard
                key={g.key}
                kind={g.key}
                label={g.label}
                accounts={data.groups[g.key]}
                data={data}
                budgetId={budgetId}
                startIdx={startIdx}
                range={range}
                open={!collapsed.has(g.key)}
                onToggle={() => toggle(g.key)}
              />
            ))}
          </div>
          <div className="space-y-4 self-start lg:sticky lg:top-6">
            <SummaryCard data={data} />
            <EmergencyFundCard key={budgetId} budgetId={budgetId} data={data.emergencyFund} />
            <SpendingPaceCard byDay={data.spendingByDay} month={data.month} today={data.today} />
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── To do ──────────────────────────────────────────────────────────────────

function TodoList({ todos, budgetId }: { todos: Data["todos"]; budgetId: string }) {
  const money = useMoney();
  if (todos.length === 0) {
    return (
      <div className="flex items-center gap-2 text-[13px] text-ink-3">
        <CircleCheck className="size-4 text-brand" /> All caught up: nothing to approve, nothing overspent, every dollar assigned.
      </div>
    );
  }
  const icon = { sync: AlertTriangle, approve: Inbox, overspent: AlertTriangle, assign: Wallet } as const;
  return (
    <section className="card overflow-hidden">
      <ul className="divide-y divide-line">
        {todos.map((t, i) => {
          const Icon = icon[t.kind];
          const bad = t.kind === "sync" || t.kind === "overspent" || (t.kind === "assign" && (t.amount ?? 0) < 0);
          const body = (
            <>
              <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-full", bad ? "bg-neg-soft text-neg-soft-ink" : "bg-brand-soft text-brand-soft-ink")}>
                <Icon className="size-3.5" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-[14px] font-medium">{t.text}</div>
                {t.detail && <div className="truncate text-[12px] text-ink-3">{t.detail}</div>}
              </div>
              {t.amount !== undefined && (
                <span className={cn("text-[14px] font-semibold tabular-nums", t.amount < 0 ? "text-neg" : "text-brand-strong")}>{money(t.amount)}</span>
              )}
              <ChevronRight className="size-4 text-ink-3" />
            </>
          );
          const cls = "flex items-center gap-3 px-4 py-2.5 hover:bg-surface-2 sm:px-5";
          return (
            <li key={i}>
              {t.to === "plan" ? (
                <Link to="/b/$budgetId" params={{ budgetId }} className={cls}>{body}</Link>
              ) : t.to === "accounts" ? (
                <Link to="/b/$budgetId/accounts" params={{ budgetId }} search={{ unapproved: true }} className={cls}>{body}</Link>
              ) : (
                <Link to="/b/$budgetId/bank-sync" params={{ budgetId }} className={cls}>{body}</Link>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ─── Account groups ─────────────────────────────────────────────────────────

function GroupCard({
  kind,
  label,
  accounts,
  data,
  budgetId,
  startIdx,
  range,
  open,
  onToggle,
}: {
  kind: Kind;
  label: string;
  accounts: Account[];
  data: Data;
  budgetId: string;
  startIdx: number;
  range: Range;
  open: boolean;
  onToggle: () => void;
}) {
  const money = useMoney();
  const total = accounts.reduce((s, a) => s + a.balance, 0);
  const start = accounts.reduce((s, a) => s + (a.history[startIdx] ?? 0), 0);
  const end = accounts.reduce((s, a) => s + (a.history.at(-1) ?? 0), 0);
  const change = end - start;
  // Positive net balances are credits, not negative debt.
  const startingDebt = Math.max(0, -start);
  const debtChange = Math.max(0, -end) - startingDebt;
  const showDebtChange = (kind === "credit" || kind === "loans") && debtChange !== 0;
  const inv = data.investments;
  return (
    <section className="card overflow-hidden">
      <div className="flex items-center gap-3 px-4 py-3 sm:px-5">
        <button onClick={onToggle} className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 gap-y-0.5 text-left" aria-expanded={open}>
          <ChevronDown className={cn("size-4 self-center text-ink-3 transition-transform", !open && "-rotate-90")} />
          <span className="text-[15px] font-bold">{label}</span>
          {change !== 0 && (
            <span className="text-[13px] font-medium">
              {showDebtChange ? (
                <Gain value={debtChange} base={startingDebt} className={debtChange > 0 ? "text-neg" : "text-brand-strong"} />
              ) : (
                <Gain value={change} base={Math.abs(start)} />
              )}
              <span className="ml-1.5 font-normal text-ink-3">{RANGE_TEXT[range]} change</span>
            </span>
          )}
        </button>
        {kind === "investments" && inv.gain !== null && (
          <span className="hidden text-[12px] font-medium text-ink-3 sm:block" title="Unrealized gain/loss">
            <Gain value={inv.gain} base={inv.gainBase} />
          </span>
        )}
        <span className={cn("text-[15px] font-bold tabular-nums", total < 0 && "text-neg")}>{money(total)}</span>
      </div>
      {open && (
        <ul className="divide-y divide-line border-t border-line">
          {accounts.map((a) => (
            <AccountRow key={a.id} account={a} kind={kind} data={data} budgetId={budgetId} startIdx={startIdx} />
          ))}
        </ul>
      )}
    </section>
  );
}

function AccountRow({ account: a, kind, data, budgetId, startIdx }: { account: Account; kind: Kind; data: Data; budgetId: string; startIdx: number }) {
  const money = useMoney();
  const loan = kind === "loans" ? data.loans.find((l) => l.id === a.id) : undefined;
  const paid = loan?.original ? Math.max(0, Math.min(1, 1 - loan.owed / loan.original)) : null;
  const subtitle = loan
    ? [loan.rate !== null && `${loan.rate}% APR`, loan.payment !== null && `${money(loan.payment)}/mo`, loan.payoffMonth && `paid off ${monthLabel(loan.payoffMonth)}`]
        .filter(Boolean)
        .join(" · ") || ACCOUNT_TYPE_LABELS[a.type]
    : ACCOUNT_TYPE_LABELS[a.type];
  return (
    <li>
      <Link
        to="/b/$budgetId/accounts/$accountId"
        params={{ budgetId, accountId: a.id }}
        className="grid grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-x-3 px-4 py-2.5 hover:bg-surface-2 sm:px-5 sm:grid-cols-[28px_minmax(0,1fr)_96px_150px]"
      >
        <span className="flex size-7 items-center justify-center rounded-full bg-surface-2 text-ink-2">
          <TypeIcon type={a.type} kind={kind} />
        </span>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="truncate text-[14px] font-medium">{a.name}</span>
            {a.unapproved > 0 && (
              <span className="shrink-0 rounded-full bg-brand-soft px-1.5 text-[11px] font-semibold text-brand-soft-ink">{a.unapproved} new</span>
            )}
          </div>
          <div className="truncate text-[12px] text-ink-3">{subtitle}</div>
          {paid !== null && (
            <div className="mt-1 flex max-w-64 items-center gap-2">
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-3">
                <div className="h-full rounded-full bg-brand" style={{ width: `${paid * 100}%` }} />
              </div>
              <span className="text-[11px] tabular-nums text-ink-3">{Math.round(paid * 100)}% paid</span>
            </div>
          )}
        </div>
        <Sparkline values={a.history.slice(startIdx)} className="hidden sm:block" />
        <div className="text-right">
          <div className={cn("text-[14px] font-semibold tabular-nums", a.balance < 0 && "text-neg")}>{money(a.balance)}</div>
          <div className="text-[11px] text-ink-3">{a.syncedAt ? ago(a.syncedAt) : "manual"}</div>
        </div>
      </Link>
    </li>
  );
}

/** Small balance line, no axes. Flat history draws a flat line. */
function Sparkline({ values, className }: { values: number[]; className?: string }) {
  const demo = useDemoMode();
  if (values.length < 2 || demo) return <span className={className} />;
  const step = Math.max(1, Math.floor(values.length / 60));
  const v = values.filter((_, i) => i % step === 0 || i === values.length - 1);
  const lo = Math.min(...v);
  const hi = Math.max(...v);
  const W = 96;
  const H = 28;
  const pts = v.map((x, i) => `${((i / (v.length - 1)) * W).toFixed(1)},${(hi === lo ? H / 2 : H - 2 - ((x - lo) / (hi - lo)) * (H - 4)).toFixed(1)}`);
  const up = v.at(-1)! >= v[0]!;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className={className} aria-hidden>
      <polyline points={pts.join(" ")} fill="none" stroke={up ? "var(--accent-strong)" : "var(--neg)"} strokeOpacity={0.8} strokeWidth={1.5} strokeLinejoin="round" />
    </svg>
  );
}

function TypeIcon({ type, kind }: { type: string; kind: Kind }) {
  const cls = "size-3.5";
  if (kind === "credit") return <CreditCard className={cls} />;
  if (kind === "investments") return <ChartCandlestick className={cls} />;
  if (kind === "loans") return type === "MORTGAGE" ? <Home className={cls} /> : <Building2 className={cls} />;
  if (kind === "property") return <Home className={cls} />;
  if (type === "SAVINGS") return <PiggyBank className={cls} />;
  if (type === "CASH") return <Banknote className={cls} />;
  return <Landmark className={cls} />;
}

// ─── Summary ────────────────────────────────────────────────────────────────

function SummaryCard({ data }: { data: Data }) {
  const money = useMoney();
  // Each account counts by the sign of its own balance, like the Net Worth report.
  const side = (sign: 1 | -1) => {
    const parts = GROUPS.map((g) => ({
      ...g,
      value: data.groups[g.key].reduce((s, a) => (Math.sign(a.balance) === sign ? s + Math.abs(a.balance) : s), 0),
    })).filter((p) => p.value > 0);
    return { parts, total: parts.reduce((s, p) => s + p.value, 0) };
  };
  const assets = side(1);
  const debts = side(-1);
  return (
    <section className="card px-4 py-4 sm:px-5">
      <h2 className="text-[15px] font-bold">Summary</h2>
      {[
        { label: "Assets", ...assets },
        { label: "Liabilities", ...debts },
      ]
        .filter((s) => s.total > 0)
        .map((s) => (
          <div key={s.label} className="mt-4">
            <div className="flex items-baseline justify-between text-[14px] font-semibold">
              {s.label}
              <span className="tabular-nums">{money(s.total)}</span>
            </div>
            <div className="mt-2 flex h-2.5 gap-0.5 overflow-hidden rounded-full">
              {s.parts.map((p) => (
                <div key={p.key} style={{ width: `${(p.value / s.total) * 100}%`, background: p.color }} title={p.label} />
              ))}
            </div>
            <ul className="mt-2.5 space-y-1 text-[13px]">
              {s.parts.map((p) => (
                <li key={p.key} className="flex items-center gap-2">
                  <span className="size-2 rounded-full" style={{ background: p.color }} />
                  <span className="flex-1 text-ink-2">{p.label}</span>
                  <span className="tabular-nums">{money(p.value)}</span>
                  <span className="w-12 text-right tabular-nums text-ink-3">{((p.value / s.total) * 100).toFixed(1)}%</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
    </section>
  );
}

function ago(iso: string) {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}
