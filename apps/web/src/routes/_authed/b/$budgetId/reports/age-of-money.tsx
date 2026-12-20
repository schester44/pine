import { createFileRoute } from "@tanstack/react-router";
import { Clock, Info } from "lucide-react";
import { DataPanel, DataPanelBody, DataPanelHeader } from "@/components/ui/card";
import z from "zod";
import { getAgeOfMoneyAction } from "@/entities/budget/actions";
import { todayISO } from "@/lib/money";
import { AgeOfMoneyChart } from "@/components/reports/age-of-money-chart";
import { cn } from "@/lib/utils";

const RANGES = { "6m": { label: "6 Months", months: 6 }, "1y": { label: "1 Year", months: 12 }, "2y": { label: "2 Years", months: 24 } };
type Range = keyof typeof RANGES;

export const Route = createFileRoute("/_authed/b/$budgetId/reports/age-of-money")({
  validateSearch: z.object({ range: z.enum(["6m", "1y", "2y"]).optional() }),
  // One fetch covers every range; the range only slices it.
  loader: ({ params }) => getAgeOfMoneyAction({ data: { budgetId: params.budgetId, today: todayISO(), months: 24 } }),
  component: AgeOfMoneyPage,
});

const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;

function AgeOfMoneyPage() {
  const data = Route.useLoaderData();
  const range: Range = Route.useSearch().range ?? "6m";
  const navigate = Route.useNavigate();
  const points = data.points.slice(-RANGES[range].months);

  return (
    <div className="mx-auto max-w-7xl space-y-4 px-4 py-5 sm:px-6">
      <h1 className="page-title">Age of Money</h1>

      <DataPanel>
        <DataPanelHeader title="Age of money over time" icon={<Clock />} actions={
          <div role="group" aria-label="Chart range" className="flex gap-0.5 rounded-full bg-surface-2 p-1">
            {(Object.keys(RANGES) as Range[]).map((r) => (
              <button
                key={r}
                type="button"
                aria-pressed={r === range}
                onClick={() => navigate({ search: { range: r === "6m" ? undefined : r }, replace: true })}
                className={cn(
                  "rounded-full border px-3 py-1 text-[13px] font-medium",
                  r === range ? "border-line bg-surface text-ink" : "border-transparent text-ink-2 hover:bg-surface-3",
                )}
              >
                {RANGES[r].label}
              </button>
            ))}
          </div>
        } />
        <DataPanelBody>
          <div className="text-[13px] text-ink-2">Current</div>
          <div className="text-[24px] font-semibold tracking-tight tabular-nums">{data.current === null ? "—" : days(data.current)}</div>
          {data.current === null && (
            <p className="mt-2 text-[14px] text-ink-3">Age of Money appears once you have 10 cash outflows.</p>
          )}
          <AgeOfMoneyChart points={points} />
        </DataPanelBody>
      </DataPanel>

      <DataPanel>
        <DataPanelHeader title="Understanding Age of Money" icon={<Info />} />
        <DataPanelBody className="space-y-2 text-[14px] text-ink-2">
          <p>Age of Money is how long, on average, money sits in your account(s) between earning and spending it.</p>
          <p>
            Each dollar you spend is taken from your oldest income first. The number is the average age of the money used
            by your last 10 cash outflows. Credit card purchases count when you pay the card; transfers between your
            budget accounts don't count.
          </p>
        </DataPanelBody>
      </DataPanel>
    </div>
  );
}
