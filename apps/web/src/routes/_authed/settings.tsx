import { createFileRoute, Link, Outlet } from "@tanstack/react-router";
import { PageTabs, pageTabActiveClass, pageTabClass } from "@/components/ui/page-tabs";

export const Route = createFileRoute("/_authed/settings")({
  component: SettingsLayout,
});

const tabs = [
  { label: "Members", to: "/settings/team" },
  { label: "Budgets", to: "/settings/budgets" },
  { label: "Account", to: "/settings/account" },
] as const;

function SettingsLayout() {
  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-8">
      <div>
        <h1 className="page-title">Settings</h1>
        <p className="page-subtitle mt-1">Your household, its budgets, and your login</p>
      </div>

      <PageTabs label="Settings">
        {tabs.map((tab) => (
          <Link key={tab.to} to={tab.to} className={pageTabClass} activeProps={{ className: pageTabActiveClass }}>
            {tab.label}
          </Link>
        ))}
      </PageTabs>

      <Outlet />
    </div>
  );
}
