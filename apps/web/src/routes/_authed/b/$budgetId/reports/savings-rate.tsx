import { createFileRoute } from "@tanstack/react-router";
import { ChartNoAxesCombined, CircleHelp, Table2 } from "lucide-react";
import { useMoney } from "@/components/budget/demo-mode";
import { SavingsRateChart } from "@/components/reports/savings-rate-chart";
import { formatRate } from "@/components/reports/shared";
import { DataPanel, DataPanelBody, DataPanelHeader } from "@/components/ui/card";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { getSavingsRateAction } from "@/entities/budget/actions";
import { monthLabel, todayISO } from "@/lib/money";

export const Route = createFileRoute("/_authed/b/$budgetId/reports/savings-rate")({
  loader: ({ params }) => getSavingsRateAction({ data: { budgetId: params.budgetId, today: todayISO() } }),
  component: SavingsRatePage,
});

const columns = [
  { key: "income", title: "Take-home income" },
  { key: "spending", title: "Spending" },
  { key: "saved", title: "Saved" },
  { key: "rate", title: "Savings rate" },
  { key: "savingsTransfers", title: "To savings (net)" },
  { key: "investmentTransfers", title: "To investments (net)" },
] as const;

function SavingsRatePage() {
  const { current, summary, months } = Route.useLoaderData();
  const money = useMoney();
  const period = months.length === 12 ? "Last 12 completed months" : `${months.length} completed month${months.length === 1 ? "" : "s"} of recorded activity`;
  const items = [
    { label: "Savings rate", value: formatRate(summary.rate) },
    { label: "Saved", value: money(summary.saved) },
    { label: "To savings (net)", value: money(summary.savingsTransfers) },
    { label: "To investments (net)", value: money(summary.investmentTransfers) },
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-4 px-4 py-5 sm:px-6">
      <div>
        <h1 className="page-title">Savings Rate</h1>
        <p className="mt-1 text-sm text-ink-2">How much of your take-home income you kept.</p>
      </div>

      <DataPanel>
        <DataPanelHeader
          title={<>{months.length > 0 ? period : "Savings over time"}<WhatCounts /></>}
          icon={<ChartNoAxesCombined />}
        />
        {months.length > 0 && (
          <dl className="grid grid-cols-2 gap-px border-b border-line bg-line sm:grid-cols-4">
            {items.map(({ label, value }) => (
              <div key={label} className="bg-surface px-4 py-3">
                <dt className="text-[13px] text-ink-2">{label}</dt>
                <dd className="mt-0.5 text-xl font-semibold tracking-tight tabular-nums text-ink">{value}</dd>
              </div>
            ))}
          </dl>
        )}
        <DataPanelBody><SavingsRateChart points={months} /></DataPanelBody>
      </DataPanel>

      <DataPanel>
        <DataPanelHeader title="By month" icon={<Table2 />} />
        <div className="overflow-x-auto">
          <table className="w-full whitespace-nowrap text-sm tabular-nums">
            <thead className="bg-surface-2 text-[11px] uppercase text-ink-3">
              <tr>
                <th scope="col" className="px-4 py-2 text-left font-semibold">Month</th>
                {columns.map(({ key, title }) => <th key={key} scope="col" className="px-4 py-2 text-right font-semibold">{title}</th>)}
              </tr>
            </thead>
            <tbody>
              {[current, ...months.toReversed()].map((row) => (
                <tr key={row.month} className="border-t border-line">
                  <th scope="row" className="px-4 py-2 text-left font-medium text-ink">
                    {monthLabel(row.month)}
                    {row === current && <span className="ml-2 text-xs font-normal text-ink-3">Month to date</span>}
                  </th>
                  {columns.map(({ key }) => (
                    <td key={key} className={`px-4 py-2 text-right ${key === "rate" || key === "saved" ? "font-semibold text-ink" : "text-ink-2"}`}>
                      {key === "rate" ? formatRate(row.rate) : money(row[key])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </DataPanel>
    </div>
  );
}

function WhatCounts() {
  return (
    <Popover>
      <PopoverTrigger
        aria-label="What counts"
        className="inline-flex size-5 items-center justify-center rounded-full text-ink-3 hover:text-ink focus-visible:outline-2 focus-visible:outline-brand-strong"
      >
        <CircleHelp className="size-4" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(28rem,calc(100vw-2rem))] space-y-2 p-4 text-sm font-normal text-ink-2">
        <h3 className="font-semibold text-ink">What counts</h3>
        <p>Saved is recorded take-home income minus categorized spending, net of refunds. The rate divides that by income and is blank when income is zero or negative. The trailing rate uses total income and spending, not an average of monthly rates.</p>
        <p>Checking-to-savings transfers and transfers from the budget to Investment accounts show separately, minus money moved back. They don’t count as spending or add to your rate. Record both as transfers in Pine, not as separate purchases or deposits.</p>
        <p>Only approved budget transactions count. Starting balances, balance adjustments, investment gains, and payroll 401(k) contributions aren’t included. Categorized transfers to other tracking accounts, such as loan payments, still count as budget spending.</p>
      </PopoverContent>
    </Popover>
  );
}
