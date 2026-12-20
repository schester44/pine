import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { ChartPie, List, ListChecks } from "lucide-react";
import { EVERYTHING_ELSE, spendingBreakdown, type BreakdownSlice } from "@pine/budget";
import { getSpendingAction, listSpendingTransactionsAction } from "@/entities/budget/actions";
import { BreakdownDonut, type DonutSlice } from "@/components/reports/breakdown-donut";
import { AccountFilter, GroupedFilter } from "@/components/reports/grouped-filter";
import { MonthRange } from "@/components/reports/month-range";
import { useSavedFilters } from "@/components/reports/shared";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { DataPanel, DataPanelBody, DataPanelHeader } from "@/components/ui/card";
import { Amount, MoneyChart, useDemoMode, useMoney } from "@/components/budget/demo-mode";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authed/b/$budgetId/reports/spending-breakdown")({
  loader: ({ params }) => getSpendingAction({ data: { budgetId: params.budgetId } }),
  component: SpendingBreakdownPage,
});

type Saved = { from: string; to: string; accounts: string[]; categories: string[]; by: "categories" | "groups" };

// Distinct category colors in rank order, shared by the donut and the list.
const PALETTE = ["#5b5bd6", "#9ad25b", "#f2c94c", "#d0626a", "#7c8cf8", "#c6f27b", "#e0a35b", "#56c2e6", "#b38cf0", "#3fb68b", "#e0607e", "#a8a8ff"];
const ELSE_COLOR = "#c7c9f5";

function SpendingBreakdownPage() {
  const money = useMoney();
  const demo = useDemoMode();
  const data = Route.useLoaderData();
  const { budgetId } = Route.useParams();
  const [saved, update] = useSavedFilters<Saved>(`pine:reports:spending-breakdown:${budgetId}`);
  const [drill, setDrill] = useState<{ title: string; categoryIds: string[] } | null>(null);

  const max = data.currentMonth;
  const min = data.rows.reduce((m, r) => (r.month < m ? r.month : m), max);
  const inRange = (m: string | undefined, fallback: string) => (m && m >= min && m <= max ? m : fallback);
  const thisYear = `${max.slice(0, 4)}-01`;
  const from = inRange(saved.from, thisYear < min ? min : thisYear);
  const to = inRange(saved.to, max);
  const exAccounts = saved.accounts ?? [];
  const exCategories = saved.categories ?? [];
  const by = saved.by ?? "categories";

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

  const result = useMemo(() => {
    const skipA = new Set(exAccounts);
    const skipC = new Set(exCategories);
    return spendingBreakdown(
      data.rows,
      from,
      to,
      (r) => !skipA.has(r.accountId) && !skipC.has(r.categoryId),
      by === "groups" ? (id) => groupOf.get(id) ?? id : (id) => id,
    );
  }, [data.rows, from, to, exAccounts, exCategories, by, groupOf]);

  // One color per key, shared by the donut and the list.
  const colorOf = useMemo(() => {
    const m = new Map<string, string>();
    result.slices.forEach((s, i) => m.set(s.key, s.key === EVERYTHING_ELSE ? ELSE_COLOR : PALETTE[i % PALETTE.length]!));
    return (key: string) => m.get(key) ?? ELSE_COLOR;
  }, [result.slices]);

  const nameOf = (key: string) => (key === EVERYTHING_ELSE ? "Everything Else" : (names.get(key) ?? "Unknown"));
  const slices: DonutSlice[] = result.slices.map((s) => ({
    key: s.key,
    name: nameOf(s.key),
    spent: s.spent,
    share: s.share,
    color: colorOf(s.key),
  }));

  // Drill-down: the categories behind a key (a group expands to its categories, minus excluded ones).
  const openDrill = (key: string) => {
    const slice: BreakdownSlice | undefined = result.slices.find((s) => s.key === key) ?? result.items.find((s) => s.key === key);
    if (!slice) return;
    setDrill({ title: nameOf(key), categoryIds: slice.members });
  };

  return (
    <div className="@container mx-auto max-w-7xl space-y-4 px-4 py-5 sm:px-6">
      <h1 className="page-title">Spending Breakdown</h1>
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
      </div>

      <div className="grid items-start gap-4 @min-[49rem]:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-4">
          <DataPanel>
            <DataPanelHeader title="Total spending" icon={<ChartPie />} actions={
              <div role="group" aria-label="Group spending by" className="flex gap-0.5 rounded-full bg-surface-2 p-1">
                {(["categories", "groups"] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={v === by}
                    onClick={() => update({ by: v })}
                    className={cn(
                      "rounded-full border px-3 py-1 text-[13px] font-medium capitalize",
                      v === by ? "border-line bg-surface text-ink" : "border-transparent text-ink-2 hover:bg-surface-3",
                    )}
                  >
                    {v}
                  </button>
                ))}
              </div>
            } />
            <DataPanelBody>
              {demo && result.items.length > 0 && (
                <Amount cents={result.total} className="block text-[24px] font-semibold tracking-tight tabular-nums" />
              )}
              {result.items.length === 0 ? (
                <div className="py-16 text-center text-[14px] text-ink-3">No spending in this range.</div>
              ) : (
                <MoneyChart><BreakdownDonut slices={slices} total={result.total} onSelect={openDrill} /></MoneyChart>
              )}
            </DataPanelBody>
          </DataPanel>

          <DataPanel className="overflow-hidden">
            <DataPanelHeader title="Spending summary" icon={<ListChecks />} />
            <dl className="grid grid-cols-2 gap-px bg-line">
              <Stat label="Monthly average" value={money(result.averageMonthly)} />
              <Stat label="Daily average" value={money(result.averageDaily)} />
              <Stat
                label={by === "groups" ? "Most frequent group" : "Most frequent category"}
                value={result.mostFrequent ? nameOf(result.mostFrequent.key) : "—"}
                sub={result.mostFrequent ? `${result.mostFrequent.count} transactions` : undefined}
              />
              <Stat
                label="Largest outflow"
                value={result.largest?.payee ?? (result.largest ? "(no payee)" : "—")}
                sub={result.largest ? `${money(result.largest.amount)} · ${nameOf(result.largest.key)}` : undefined}
              />
            </dl>
          </DataPanel>
        </div>

        <DataPanel className="overflow-hidden">
          <DataPanelHeader title={by === "groups" ? "Spending by group" : "Spending by category"} icon={<List />} />
          {result.items.length > 0 && (
            <div className="overscroll-contain @min-[49rem]:max-h-[max(18rem,calc(100vh-15rem))] @min-[49rem]:overflow-y-auto">
              <table className="w-full table-fixed border-separate border-spacing-0 text-[13px]">
                <thead className="sticky top-0 z-10 bg-surface-2 text-[11px] uppercase tracking-[0.08em] text-ink-3">
                  <tr className="[&>th]:border-b [&>th]:border-line">
                    <th className="py-2 pl-4 text-left font-semibold">{by === "groups" ? "Group" : "Category"}</th>
                    <th className="w-13 py-2 text-right font-semibold">Share</th>
                    <th className="w-28 py-2 pr-4 text-right font-semibold">Spent</th>
                  </tr>
                </thead>
                <tbody>
                  {result.items.map((i) => {
                    const name = nameOf(i.key);
                    const color = colorOf(i.key);
                    return (
                      <tr key={i.key} className="group relative hover:bg-surface-2 focus-within:bg-surface-2 [&:not(:last-child)>td]:border-b [&>td]:border-line">
                        <td className="px-4 py-2">
                          <button type="button" onClick={() => openDrill(i.key)} className="block max-w-full rounded-sm text-left font-medium after:absolute after:inset-0 group-hover:underline focus-visible:underline" title={name}>
                            <span className="block truncate">{name}</span>
                          </button>
                          <span aria-hidden="true" className="mt-1 block h-1 max-w-full rounded-full" style={{ width: `${Math.max(2, (i.share / (result.items[0]?.share || 1)) * 100)}%`, background: color }} />
                        </td>
                        <td className="py-2 text-right tabular-nums text-ink-3">{(i.share * 100).toFixed(i.share < 0.1 ? 1 : 0)}%</td>
                        <td className="py-2 pr-4 text-right font-semibold tabular-nums">{money(i.spent)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {result.items.length === 0 && <p className="px-4 py-5 text-[13px] text-ink-3">No spending to list.</p>}
        </DataPanel>
      </div>

      <TransactionsDialog
        budgetId={budgetId}
        drill={drill}
        from={from}
        to={to}
        excludedAccountIds={exAccounts}
        onClose={() => setDrill(null)}
      />
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="min-w-0 bg-surface px-4 py-3">
      <dt className="text-[12px] text-ink-2">{label}</dt>
      <dd title={value} className="mt-0.5 truncate text-[18px] font-semibold tabular-nums">{value}</dd>
      {sub && <dd className="mt-0.5 text-[12px] text-ink-3">{sub}</dd>}
    </div>
  );
}

type Txn = Awaited<ReturnType<typeof listSpendingTransactionsAction>>[number];

/** YNAB's slice popup: the transactions behind a category, group or "Everything Else". */
function TransactionsDialog({
  budgetId,
  drill,
  from,
  to,
  excludedAccountIds,
  onClose,
}: {
  budgetId: string;
  drill: { title: string; categoryIds: string[] } | null;
  from: string;
  to: string;
  excludedAccountIds: string[];
  onClose: () => void;
}) {
  const money = useMoney();
  const [rows, setRows] = useState<Txn[] | null>(null);
  const [loadedFor, setLoadedFor] = useState<unknown>(null);
  if (drill && loadedFor !== drill) {
    setLoadedFor(drill);
    setRows(null);
    listSpendingTransactionsAction({ data: { budgetId, categoryIds: drill.categoryIds, from, to, excludedAccountIds } }).then(setRows);
  }
  const showCategory = (drill?.categoryIds.length ?? 0) > 1;
  const total = rows?.reduce((s, r) => s - r.amount, 0) ?? 0;

  return (
    <Dialog open={!!drill} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="w-[min(960px,95vw)] max-w-none p-0 sm:max-w-none">
        <div className="px-6 pr-14 pt-5">
          <DialogTitle className="text-[20px] font-bold">{drill?.title}</DialogTitle>
          {rows && (
            <span className="text-[14px] text-ink-3">
              {rows.length} transaction{rows.length === 1 ? "" : "s"} · {money(total)} ·{" "}
              {from === to ? from : `${from} – ${to}`}
            </span>
          )}
        </div>
        <div className="max-h-[60vh] overflow-y-auto px-6 pb-5 pt-3">
          {!rows ? (
            <div className="py-12 text-center text-[14px] text-ink-3">Loading…</div>
          ) : (
            <table className="w-full table-fixed text-[14px]">
              <thead className="sticky top-0 bg-surface text-left text-[12px] uppercase tracking-wide text-ink-3">
                <tr className="border-b border-line">
                  <th className="w-[16%] py-2 font-medium">Account</th>
                  <th className="w-[110px] py-2 font-medium">Date</th>
                  <th className="w-[26%] py-2 font-medium">Payee</th>
                  {showCategory && <th className="w-[20%] py-2 font-medium">Category</th>}
                  <th className="py-2 font-medium">Memo</th>
                  <th className="w-[120px] py-2 text-right font-medium">Amount</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={`${r.id}-${i}`} className="border-b border-line/60">
                    <td className="truncate py-2 pr-3" title={r.account}>{r.account}</td>
                    <td className="whitespace-nowrap py-2 pr-3 tabular-nums">{r.date}</td>
                    <td className="truncate py-2 pr-3" title={r.payee ?? ""}>{r.payee}</td>
                    {showCategory && <td className="truncate py-2 pr-3" title={r.category}>{r.category}</td>}
                    <td className="truncate py-2 pr-3 text-ink-3" title={r.memo ?? ""}>{r.memo}</td>
                    <td className={cn("py-2 text-right tabular-nums", r.amount > 0 && "text-brand-strong")}>{money(r.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="flex justify-end border-t border-line px-6 py-3">
          <button onClick={onClose} className="rounded-lg bg-brand px-4 py-2 text-[14px] font-semibold text-brand-ink hover:bg-brand-strong">
            Close
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
