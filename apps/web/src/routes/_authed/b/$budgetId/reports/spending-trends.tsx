import { createFileRoute } from "@tanstack/react-router";
import { ChartColumn, List } from "lucide-react";
import { DataPanel, DataPanelBody, DataPanelHeader } from "@/components/ui/card";
import { useMemo } from "react";
import { addMonths, averageSpending, spendingByMonth } from "@pine/budget";
import { getSpendingAction } from "@/entities/budget/actions";
import { AccountFilter, GroupedFilter } from "@/components/reports/grouped-filter";
import { MonthRange } from "@/components/reports/month-range";
import { Change, useSavedFilters } from "@/components/reports/shared";
import { monthLabel } from "@/lib/money";
import { Amount, MoneyChart, useMoney } from "@/components/budget/demo-mode";
import { cn } from "@/lib/utils";
import { SpendingTrendsChart } from "@/components/reports/spending-trends-chart";

export const Route = createFileRoute("/_authed/b/$budgetId/reports/spending-trends")({
  loader: ({ params }) => getSpendingAction({ data: { budgetId: params.budgetId } }),
  component: SpendingTrendsPage,
});

type Saved = { from: string; to: string; accounts: string[]; categories: string[]; stack: "groups" | "categories" };

// Distinct in light and dark mode; assigned in plan order so a group keeps its color.
const PALETTE = ["#5b5bd6", "#c6f27b", "#7c8cf8", "#f2c94c", "#2f2f8f", "#9ad25b", "#e0607e", "#56c2e6", "#b38cf0", "#f2994a", "#3fb68b", "#a8a8ff"];
const OTHER = "__other";
const MAX_SERIES = 11;

function SpendingTrendsPage() {
  const money = useMoney();
  const data = Route.useLoaderData();
  const { budgetId } = Route.useParams();
  const [saved, update] = useSavedFilters<Saved>(`pine:reports:spending-trends:${budgetId}`);

  const max = data.currentMonth;
  const min = data.rows.reduce((m, r) => (r.month < m ? r.month : m), max);
  const inRange = (m: string | undefined, fallback: string) => (m && m >= min && m <= max ? m : fallback);
  const from = inRange(saved.from, addMonths(max, -5) < min ? min : addMonths(max, -5));
  const to = inRange(saved.to, max);
  const exAccounts = saved.accounts ?? [];
  const exCategories = saved.categories ?? [];
  const stack = saved.stack ?? "groups";

  const categoryItems = useMemo(
    () =>
      data.groups.flatMap((g) =>
        g.categories.map((c) => ({ id: c.id, name: c.name, group: g.id, hint: c.deleted ? "deleted" : c.hidden ? "hidden" : undefined })),
      ),
    [data.groups],
  );
  const groupOf = useMemo(() => new Map(data.groups.flatMap((g) => g.categories.map((c) => [c.id, g.id]))), [data.groups]);
  const names = useMemo(
    () => new Map([...data.groups.map((g) => [g.id, g.name] as const), ...categoryItems.map((c) => [c.id, c.name] as const)]),
    [data.groups, categoryItems],
  );

  const months = useMemo(() => {
    const skipA = new Set(exAccounts);
    const skipC = new Set(exCategories);
    return spendingByMonth(
      data.rows,
      from,
      to,
      (r) => !skipA.has(r.accountId) && !skipC.has(r.categoryId),
      stack === "groups" ? (id) => groupOf.get(id) ?? id : undefined,
    );
  }, [data.rows, from, to, exAccounts, exCategories, stack, groupOf]);

  // Series in plan order; beyond MAX_SERIES the smallest are folded into "Other".
  const series = useMemo(() => {
    const totals = new Map<string, number>();
    for (const m of months) for (const [k, v] of Object.entries(m.byKey)) totals.set(k, (totals.get(k) ?? 0) + v);
    const order = stack === "groups" ? data.groups.map((g) => g.id) : categoryItems.map((c) => c.id);
    const keys = order.filter((k) => (totals.get(k) ?? 0) > 0);
    const keep = new Set([...keys].sort((a, b) => totals.get(b)! - totals.get(a)!).slice(0, keys.length > MAX_SERIES + 1 ? MAX_SERIES : keys.length));
    const list = keys.filter((k) => keep.has(k)).map((k, i) => ({ key: k, name: names.get(k) ?? "?", color: PALETTE[i % PALETTE.length]! }));
    const folded = keys.filter((k) => !keep.has(k));
    if (folded.length) list.push({ key: OTHER, name: `Other (${folded.length})`, color: "#9ca3af" });
    return { list, fold: (k: string) => (keep.has(k) ? k : OTHER) };
  }, [months, stack, data.groups, categoryItems, names]);

  const total = months.reduce((s, m) => s + m.total, 0);
  const average = averageSpending(months);

  return (
    <div className="mx-auto max-w-7xl space-y-4 px-4 py-5 sm:px-6">
      <h1 className="page-title">Spending Trends</h1>
      <div className="flex flex-wrap items-center gap-3">
        <MonthRange from={from} to={to} min={min} max={max} onChange={(f, t) => update({ from: f, to: t })} />
        <GroupedFilter
          noun="Categories"
          groups={data.groups.map((g) => ({ key: g.id, label: g.name }))}
          items={categoryItems}
          excluded={exCategories}
          onChange={(x) => update({ categories: x })}
        />
        <AccountFilter accounts={data.accounts} excluded={exAccounts} onChange={(x) => update({ accounts: x })} />
        <div className="ml-auto flex rounded-full bg-surface p-1 shadow-card">
          {(["groups", "categories"] as const).map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={s === stack}
              onClick={() => update({ stack: s })}
              className={cn(
                "rounded-full px-3.5 py-1.5 text-[13px] font-medium capitalize text-ink-2",
                s === stack ? "bg-surface-3 text-ink" : "hover:text-ink",
              )}
            >
              By {s === "groups" ? "group" : "category"}
            </button>
          ))}
        </div>
      </div>

      <DataPanel>
        <DataPanelHeader title="Spending over time" icon={<ChartColumn />} />
        <DataPanelBody>
          <div className="flex flex-wrap items-end gap-x-10 gap-y-3">
            <div>
              <div className="text-[13px] text-ink-2">Monthly average</div>
              <Amount cents={average} className="block text-[24px] font-semibold tracking-tight tabular-nums" />
            </div>
            <div>
              <div className="text-[13px] text-ink-2">Total spending</div>
              <Amount cents={total} className="block text-[18px] font-semibold tabular-nums" />
            </div>
          </div>
          <MoneyChart><SpendingTrendsChart months={months} series={series.list} fold={series.fold} average={average} /></MoneyChart>
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-[12px] text-ink-2">
            {series.list.map((s) => (
              <span key={s.key} className="flex items-center gap-1.5">
                <span className="size-2.5 rounded-sm" style={{ background: s.color }} />
                {s.name}
              </span>
            ))}
          </div>
        </DataPanelBody>
      </DataPanel>

      <DataPanel className="overflow-hidden">
        <DataPanelHeader title="Monthly spending" icon={<List />} />
        <div className="grid grid-cols-[1fr_1fr_1.35fr] gap-2 border-b border-line bg-surface-2 px-4 py-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-3 sm:gap-5">
          <span>Month</span>
          <span className="text-right">Total Spending</span>
          <span className="text-right" title="Difference from the average monthly spending for the selected range">
            Compared to Average
          </span>
        </div>
        {[...months].reverse().map((m) => (
          <div key={m.month} className="grid grid-cols-[1fr_1fr_1.35fr] items-baseline gap-2 border-b border-line px-4 py-2 text-[13px] last:border-0 sm:gap-5">
            <span>{monthLabel(m.month)}</span>
            <span className="text-right font-semibold tabular-nums">{money(m.total)}</span>
            <span className="text-right">
              <Change value={m.total - average} base={average} good={m.total <= average} neutral />
            </span>
          </div>
        ))}
      </DataPanel>
    </div>
  );
}
