import { createFileRoute } from "@tanstack/react-router";
import { List, Scale } from "lucide-react";
import { DataPanel, DataPanelBody, DataPanelHeader } from "@/components/ui/card";
import { useMemo } from "react";
import { addMonths, summarizeNetWorth, type NetWorthPoint } from "@pine/budget";
import { getNetWorthAction } from "@/entities/budget/actions";
import { AccountFilter } from "@/components/reports/grouped-filter";
import { MonthRange } from "@/components/reports/month-range";
import { Change, useSavedFilters } from "@/components/reports/shared";
import { NetWorthChart } from "@/components/reports/net-worth-chart";
import { monthLabel } from "@/lib/money";
import { Amount, MoneyChart, useMoney } from "@/components/budget/demo-mode";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authed/b/$budgetId/reports/net-worth")({
  loader: ({ params }) => getNetWorthAction({ data: { budgetId: params.budgetId } }),
  component: NetWorthPage,
});

type Saved = { from: string; to: string; excluded: string[] };

function NetWorthPage() {
  const money = useMoney();
  const { accounts, months } = Route.useLoaderData();
  const { budgetId } = Route.useParams();
  const [saved, update] = useSavedFilters<Saved>(`pine:reports:net-worth:${budgetId}`);

  const min = months[0]!.month;
  const max = months.at(-1)!.month;
  const inRange = (m: string | undefined, fallback: string) => (m && m >= min && m <= max ? m : fallback);
  const from = inRange(saved.from, min);
  const to = inRange(saved.to, max);
  const excluded = saved.excluded ?? [];

  const points = useMemo(() => {
    const skip = new Set(excluded);
    return summarizeNetWorth(
      months.filter((m) => m.month >= from && m.month <= to),
      (id) => !skip.has(id),
    );
  }, [months, from, to, excluded]);

  const last = points.at(-1)!;
  const first = points[0]!;
  const change = last.netWorth - first.netWorth;

  return (
    <div className="mx-auto max-w-7xl space-y-4 px-4 py-5 sm:px-6">
      <h1 className="page-title">Net Worth</h1>
      <div className="flex flex-wrap items-center gap-3">
        <MonthRange from={from} to={to} min={min} max={max} onChange={(f, t) => update({ from: f, to: t })} />
        <AccountFilter accounts={accounts} excluded={excluded} onChange={(x) => update({ excluded: x })} />
      </div>

      <DataPanel>
        <DataPanelHeader title="Net worth over time" icon={<Scale />} />
        <DataPanelBody>
          <div className="flex flex-wrap items-end gap-x-10 gap-y-3">
            <Figure label="Net worth" value={<Amount cents={last.netWorth} className="text-[24px] font-semibold tracking-tight" />} />
            <Figure label="Assets" swatch="bg-brand" value={<Amount cents={last.assets} />} />
            <Figure label="Debts" swatch="bg-neg" value={<Amount cents={last.debts} />} />
            <Figure label="Change in net worth" value={<Change value={change} base={first.netWorth} sign />} />
          </div>
          <MoneyChart><NetWorthChart points={points} /></MoneyChart>
        </DataPanelBody>
      </DataPanel>

      <DataPanel className="overflow-hidden">
        <DataPanelHeader title="Monthly balances" icon={<List />} />
        <div className="grid grid-cols-[1fr_1fr_1.35fr] gap-2 border-b border-line bg-surface-2 px-4 py-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-3 sm:gap-5">
          <span>Month</span>
          <span className="text-right">Net Worth</span>
          <span className="text-right" title="Change from the end of the previous month">
            Monthly Change
          </span>
        </div>
        {points
          .map((p, i) => ({ p, prev: i > 0 ? points[i - 1]! : null }))
          .reverse()
          .map(({ p, prev }) => (
            <div key={p.month} className="grid grid-cols-[1fr_1fr_1.35fr] items-baseline gap-2 border-b border-line px-4 py-2 text-[13px] last:border-0 sm:gap-5">
              <span>{monthLabel(p.month)}</span>
              <span className="text-right font-semibold tabular-nums">{money(p.netWorth)}</span>
              <span className="text-right">
                {prev ? <Change value={p.netWorth - prev.netWorth} base={prev.netWorth} /> : <PrevChange months={months} p={p} excluded={excluded} />}
              </span>
            </div>
          ))}
      </DataPanel>
    </div>
  );
}

/** First row of the range: compare with the month before the range, if there is one. */
function PrevChange({
  months,
  p,
  excluded,
}: {
  months: Array<{ month: string; balances: Record<string, number> }>;
  p: NetWorthPoint;
  excluded: string[];
}) {
  const before = months.find((m) => m.month === addMonths(p.month, -1));
  if (!before) return <span className="text-ink-3">—</span>;
  const skip = new Set(excluded);
  const prev = summarizeNetWorth([before], (id) => !skip.has(id))[0]!;
  return <Change value={p.netWorth - prev.netWorth} base={prev.netWorth} />;
}

function Figure({ label, value, swatch }: { label: string; value: React.ReactNode; swatch?: string }) {
  return (
    <div>
      <div className="flex items-center gap-2 text-[14px] text-ink-2">
        {swatch && <span className={cn("size-2.5 rounded-sm", swatch)} />}
        {label}
      </div>
      <div className="figure-md mt-0.5 tabular-nums">{value}</div>
    </div>
  );
}
