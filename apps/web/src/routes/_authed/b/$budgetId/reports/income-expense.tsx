import { createFileRoute } from "@tanstack/react-router";
import { ChevronDown, List } from "lucide-react";
import { DataPanel, DataPanelHeader } from "@/components/ui/card";
import { Fragment, useMemo } from "react";
import { addMonths, incomeExpense, type IvEGroup, type IvERow } from "@pine/budget";
import { getSpendingAction } from "@/entities/budget/actions";
import { AccountFilter, GroupedFilter } from "@/components/reports/grouped-filter";
import { MonthRange } from "@/components/reports/month-range";
import { useSavedFilters } from "@/components/reports/shared";
import { monthLabel } from "@/lib/money";
import { useMoney } from "@/components/budget/demo-mode";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authed/b/$budgetId/reports/income-expense")({
  loader: ({ params }) => getSpendingAction({ data: { budgetId: params.budgetId } }),
  component: IncomeExpensePage,
});

type Saved = { from: string; to: string; accounts: string[]; categories: string[]; collapsed: string[] };

// Income sources appear in the category filter as their own group; their ids are prefixed so they
// can't collide with category ids.
const INCOME_GROUP = "__income";
const incomeId = (payeeId: string | null) => `income:${payeeId ?? ""}`;

function IncomeExpensePage() {
  const data = Route.useLoaderData();
  const { budgetId } = Route.useParams();
  const [saved, update] = useSavedFilters<Saved>(`pine:reports:income-expense:${budgetId}`);

  const max = data.currentMonth;
  const min = [...data.rows, ...data.income].reduce((m, r) => (r.month < m ? r.month : m), max);
  const inRange = (m: string | undefined, fallback: string) => (m && m >= min && m <= max ? m : fallback);
  const from = inRange(saved.from, addMonths(max, -2) < min ? min : addMonths(max, -2));
  const to = inRange(saved.to, max);
  const exAccounts = saved.accounts ?? [];
  const exCategories = saved.categories ?? [];
  const collapsed = new Set(saved.collapsed ?? []);
  const toggle = (key: string) => {
    const next = new Set(collapsed);
    next.has(key) ? next.delete(key) : next.add(key);
    update({ collapsed: [...next] });
  };

  const payeeName = (id: string) => data.payees[id] ?? "(no payee)";
  const incomeOrder = (keys: string[]) => [...keys].sort((a, b) => payeeName(a).localeCompare(payeeName(b)));

  const filterGroups = useMemo(
    () => [{ key: INCOME_GROUP, label: "Income" }, ...data.groups.map((g) => ({ key: g.id, label: g.name }))],
    [data.groups],
  );
  const filterItems = useMemo(
    () => [
      ...incomeOrder(Object.keys(data.payees)).map((p) => ({ id: incomeId(p || null), name: payeeName(p), group: INCOME_GROUP })),
      ...data.groups.flatMap((g) =>
        g.categories.map((c) => ({ id: c.id, name: c.name, group: g.id, hint: c.deleted ? "deleted" : c.hidden ? "hidden" : undefined })),
      ),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data.groups, data.payees],
  );
  const names = useMemo(
    () => new Map([...data.groups.map((g) => [g.id, g.name] as const), ...data.groups.flatMap((g) => g.categories.map((c) => [c.id, c.name] as const))]),
    [data.groups],
  );

  const table = useMemo(() => {
    const skipA = new Set(exAccounts);
    const skipC = new Set(exCategories);
    return incomeExpense({
      from,
      to,
      income: data.income,
      spending: data.rows,
      includeIncome: (r) => !skipA.has(r.accountId) && !skipC.has(incomeId(r.payeeId)),
      includeSpending: (r) => !skipA.has(r.accountId) && !skipC.has(r.categoryId),
      incomeOrder,
      groupOrder: data.groups.map((g) => ({ id: g.id, categoryIds: g.categories.map((c) => c.id) })),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, from, to, exAccounts, exCategories]);

  const cols = table.months.length + 2;

  return (
    <div className="mx-auto max-w-7xl space-y-4 px-4 py-5 sm:px-6">
      <h1 className="page-title">Income v Expense</h1>
      <div className="flex flex-wrap items-center gap-3">
        <MonthRange from={from} to={to} min={min} max={max} onChange={(f, t) => update({ from: f, to: t })} />
        <GroupedFilter noun="Categories" groups={filterGroups} items={filterItems} excluded={exCategories} onChange={(x) => update({ categories: x })} />
        <AccountFilter accounts={data.accounts} excluded={exAccounts} onChange={(x) => update({ accounts: x })} />
      </div>

      <DataPanel className="overflow-hidden">
        <DataPanelHeader title="Income and expenses by month" icon={<List />} />
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[14px]">
            <thead>
              <tr className="border-b border-line bg-surface-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-3">
                <th scope="col" className="sticky left-0 z-10 min-w-[180px] bg-surface-2 px-4 py-2 text-left font-semibold sm:min-w-[260px]">Category or payee</th>
                {table.months.map((m) => (
                  <th key={m} className="min-w-[120px] px-4 py-3 text-right font-medium">
                    {short(m)}
                  </th>
                ))}
                <th className="min-w-[120px] border-l border-line px-4 py-3 text-right font-medium">Average</th>
                <th className="min-w-[130px] px-4 py-3 text-right font-medium">Total</th>
              </tr>
            </thead>
            <tbody>
              <Section label="Income" tone="pos" open={!collapsed.has("income")} onToggle={() => toggle("income")} cols={cols}>
                <Group
                  label="All Income Sources"
                  group={table.income}
                  name={payeeName}
                  open={!collapsed.has("income:all")}
                  onToggle={() => toggle("income:all")}
                />
                <TotalRow label="Total Income" row={table.income} strong />
              </Section>

              <Section label="Expense" tone="neg" open={!collapsed.has("expense")} onToggle={() => toggle("expense")} cols={cols}>
                {table.expense.map((g) => (
                  <Group
                    key={g.key}
                    label={names.get(g.key) ?? "Unknown"}
                    group={g}
                    name={(id) => names.get(id) ?? "Unknown"}
                    open={!collapsed.has(g.key)}
                    onToggle={() => toggle(g.key)}
                  />
                ))}
                <TotalRow label="Total Expenses" row={table.expenseTotal} strong />
              </Section>

              <tr className="border-t-2 border-line">
                <td className="sticky left-0 z-10 bg-surface px-5 py-4 text-[17px] font-bold">Net Income</td>
                <Cells row={table.net} colored bold />
              </tr>
            </tbody>
          </table>
        </div>
      </DataPanel>
    </div>
  );
}

const short = (m: string) => {
  const [mon, yr] = monthLabel(m).split(" ");
  return `${mon!.slice(0, 3)} ${yr}`;
};

function Section({
  label,
  tone,
  open,
  onToggle,
  cols,
  children,
}: {
  label: string;
  tone: "pos" | "neg";
  open: boolean;
  onToggle: () => void;
  cols: number;
  children: React.ReactNode;
}) {
  return (
    <>
      <tr>
        <td colSpan={cols + 1} className="px-0 pb-1 pt-5">
          <button
            onClick={onToggle}
            className={cn(
              "sticky left-0 flex items-center gap-1.5 px-4 text-[17px] font-bold",
              tone === "pos" ? "text-brand-strong" : "text-neg",
            )}
          >
            <ChevronDown className={cn("size-4 transition-transform", !open && "-rotate-90")} />
            {label}
          </button>
        </td>
      </tr>
      {open && children}
    </>
  );
}

function Group({
  label,
  group,
  name,
  open,
  onToggle,
}: {
  label: string;
  group: IvEGroup;
  name: (key: string) => string;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <>
      <tr className="border-y border-line bg-surface-2/60">
        <td className="sticky left-0 z-10 bg-surface-2 px-5 py-2">
          <button onClick={onToggle} className="flex items-center gap-1.5 text-[13px] font-semibold text-ink-2">
            {label}
            <ChevronDown className={cn("size-3.5 transition-transform", !open && "-rotate-90")} />
          </button>
        </td>
        {/* Collapsed groups show their totals on the header row. */}
        {open ? <td colSpan={group.byMonth.length + 2} /> : <Cells row={group} bold />}
      </tr>
      {open && (
        <>
          {group.rows.map((r) => (
            <tr key={r.key} className="border-b border-line/50 hover:bg-surface-2/40">
              <td className="sticky left-0 z-10 max-w-[320px] truncate bg-surface px-5 py-2" title={name(r.key)}>
                {name(r.key)}
              </td>
              <Cells row={r} />
            </tr>
          ))}
          <TotalRow label={`Total ${label}`} row={group} />
        </>
      )}
    </>
  );
}

function TotalRow({ label, row, strong }: { label: string; row: IvERow; strong?: boolean }) {
  return (
    <tr className={cn("border-b border-line", strong ? "bg-surface-2/60" : "border-t border-t-line")}>
      <td className={cn("sticky left-0 z-10 px-5 py-2.5 font-semibold", strong ? "bg-surface-2" : "bg-surface")}>{label}</td>
      <Cells row={row} bold />
    </tr>
  );
}

function Cells({ row, bold, colored }: { row: IvERow; bold?: boolean; colored?: boolean }) {
  const money = useMoney();
  const cell = (v: number, extra?: string) => (
    <td
      className={cn(
        "whitespace-nowrap px-4 py-2 text-right tabular-nums",
        bold && "font-semibold",
        v === 0 && !bold && "text-ink-3",
        colored && (v >= 0 ? "text-brand-strong" : "text-neg"),
        extra,
      )}
    >
      {money(v)}
    </td>
  );
  return (
    <>
      {row.byMonth.map((v, i) => (
        <Fragment key={i}>{cell(v)}</Fragment>
      ))}
      {cell(row.average, "border-l border-line")}
      {cell(row.total)}
    </>
  );
}
