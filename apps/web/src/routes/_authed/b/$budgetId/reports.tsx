import { createFileRoute, Link, Outlet } from "@tanstack/react-router";
import { PageTabs, pageTabActiveClass, pageTabClass } from "@/components/ui/page-tabs";

const TABS = [
  { label: "Spending Breakdown", to: "/b/$budgetId/reports/spending-breakdown" as const },
  { label: "Spending Trends", to: "/b/$budgetId/reports/spending-trends" as const },
  { label: "Net Worth", to: "/b/$budgetId/reports/net-worth" as const },
  { label: "Income v Expense", to: "/b/$budgetId/reports/income-expense" as const },
  { label: "Savings Rate", to: "/b/$budgetId/reports/savings-rate" as const },
  { label: "Retirement Projection", to: "/b/$budgetId/reports/retirement" as const },
  { label: "Age of Money", to: "/b/$budgetId/reports/age-of-money" as const },
];

export const Route = createFileRoute("/_authed/b/$budgetId/reports")({
  component: ReportsLayout,
});

function ReportsLayout() {
  const { budgetId } = Route.useParams();
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0">
        <PageTabs label="Reports" className="mx-auto max-w-7xl px-4 py-2.5 sm:px-6">
          {TABS.map((t) => (
            <Link
              key={t.label}
              to={t.to}
              params={{ budgetId }}
              activeOptions={{ exact: true, includeSearch: false }}
              className={pageTabClass}
              activeProps={{ className: pageTabActiveClass }}
            >
              {t.label}
            </Link>
          ))}
        </PageTabs>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <Outlet />
      </div>
    </div>
  );
}
