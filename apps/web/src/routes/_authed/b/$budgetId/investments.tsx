import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { getInvestmentsAction } from "@/entities/budget/actions";
import { Amount, useMoney } from "@/components/budget/demo-mode";
import {
  ActivityList,
  Gain,
  HoldingsTable,
  RangePicker,
  sliceRange,
  ValueChart,
  type Range,
} from "@/components/investments/investment-parts";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authed/b/$budgetId/investments")({
  loader: ({ params }) => getInvestmentsAction({ data: { budgetId: params.budgetId } }),
  component: InvestmentsPage,
});

function InvestmentsPage() {
  const data = Route.useLoaderData();
  const { budgetId } = Route.useParams();
  const money = useMoney();
  const [range, setRange] = useState<Range>("3m");
  const [byAccount, setByAccount] = useState(true);
  const names = useMemo(() => new Map(data.accounts.map((a) => [a.id, a.name])), [data.accounts]);
  const points = sliceRange(data.history, range);
  const change = points.length > 1 ? points.at(-1)!.value - points[0]!.value : null;

  if (data.accounts.length === 0) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-16 text-center">
        <h1 className="text-[28px] font-semibold tracking-tight">Investments</h1>
        <p className="mt-3 text-[15px] text-ink-2">
          No holdings yet. Link a brokerage or retirement account on{" "}
          <Link to="/b/$budgetId/bank-sync" params={{ budgetId }} className="font-semibold text-brand hover:underline">
            Bank Sync
          </Link>{" "}
          and its positions appear here after the next sync.
        </p>
      </div>
    );
  }

  return (
    <div>
      <div className="space-y-4 px-3 py-4 sm:space-y-5 sm:px-6 sm:py-6">
        <div className="flex items-end justify-between gap-4">
          <h1 className="text-[26px] font-semibold tracking-tight sm:text-[32px]">Investments</h1>
          {data.asOf && <span className="text-[12px] text-ink-3">As of {new Date(data.asOf).toLocaleString()}</span>}
        </div>

        <section className="card px-4 py-4 sm:px-6 sm:py-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex flex-wrap gap-x-10 gap-y-3">
              <div>
                <div className="text-[13px] text-ink-2">Total value</div>
                <Amount cents={data.total} className="text-[34px] font-extrabold tabular-nums tracking-tight" />
              </div>
              {change !== null && (
                <div>
                  <div className="text-[13px] text-ink-2">Change ({range === "all" ? "all time" : range.toUpperCase()})</div>
                  <div className="mt-2 text-[18px] font-semibold">
                    <Gain value={change} base={points[0]!.value} />
                  </div>
                </div>
              )}
              {data.gain !== null && (
                <div>
                  <div className="text-[13px] text-ink-2" title="Market value minus average cost, for positions with a known cost">
                    Unrealized gain{data.costComplete ? "" : "*"}
                  </div>
                  <div className="mt-2 text-[18px] font-semibold">
                    <Gain value={data.gain} base={data.gainBase} />
                  </div>
                </div>
              )}
              <div>
                <div className="text-[13px] text-ink-2">Cash</div>
                <div className="mt-2 text-[18px] font-semibold tabular-nums">{money(data.cash)}</div>
              </div>
            </div>
            <RangePicker value={range} onChange={setRange} />
          </div>
          <div className="mt-5">
            <ValueChart points={points} />
          </div>
          {!data.costComplete && (
            <p className="mt-3 text-[12px] text-ink-3">* Excludes positions the bank reports without a cost (such as 401k plan funds).</p>
          )}
        </section>

        <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-cols-6">
          {data.accounts.map((a) => (
            <Link
              key={a.id}
              to="/b/$budgetId/accounts/$accountId"
              params={{ budgetId, accountId: a.id }}
              className="card px-4 py-3.5 transition-shadow hover:shadow-pop"
            >
              <div className="truncate text-[13px] font-semibold">{a.name}</div>
              <div className="mt-1 text-[18px] font-bold tabular-nums">{money(a.value)}</div>
              <div className="text-[12px] text-ink-3">
                {a.positions} position{a.positions === 1 ? "" : "s"} · {data.total ? ((a.value / data.total) * 100).toFixed(0) : 0}%
              </div>
            </Link>
          ))}
        </section>

        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px] 2xl:grid-cols-[minmax(0,1fr)_420px]">
          <section className="card overflow-hidden">
            <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
              <h2 className="text-[15px] font-bold">Holdings</h2>
              <div className="flex rounded-full bg-surface-2 p-1 text-[12px]">
                {[true, false].map((v) => (
                  <button
                    key={String(v)}
                    onClick={() => setByAccount(v)}
                    className={cn("rounded-full px-3 py-1 font-medium text-ink-2", byAccount === v && "bg-surface text-ink shadow-card")}
                  >
                    {v ? "By account" : "Combined"}
                  </button>
                ))}
              </div>
            </div>
            {byAccount ? (
              data.accounts.map((a) => {
                const rows = data.holdings
                  .flatMap((h) => h.accounts.filter((x) => x.accountId === a.id).map((x) => ({
                    ...h,
                    shares: x.shares,
                    value: x.value,
                    // Per-account cost isn't kept on the combined row; scale by shares.
                    cost: h.cost !== null && h.shares ? Math.round((h.cost * x.shares) / h.shares) : null,
                    accounts: undefined,
                  })))
                  .sort((x, y) => y.value - x.value);
                return (
                  <div key={a.id} className="border-b border-line last:border-b-0">
                    <div className="flex items-center justify-between bg-surface-2 px-5 py-2 text-[13px] font-semibold">
                      {a.name}
                      <span className="tabular-nums">{money(a.value)}</span>
                    </div>
                    <HoldingsTable holdings={rows} total={a.value} />
                  </div>
                );
              })
            ) : (
              <HoldingsTable holdings={data.holdings} total={data.total} accountNames={names} />
            )}
          </section>

          <section className="card self-start overflow-hidden">
            <h2 className="border-b border-line px-5 py-3.5 text-[15px] font-bold">Activity</h2>
            <ActivityList items={data.activity} accountNames={names} />
          </section>
        </div>
      </div>
    </div>
  );
}
