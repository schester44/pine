import { createFileRoute, Link, Outlet } from "@tanstack/react-router";
import { PageTabs, pageTabActiveClass, pageTabClass } from "@/components/ui/page-tabs";

export const Route = createFileRoute("/_authed/developers")({
  component: DevelopersLayout,
});

const tabs = [
  { label: "MCP", to: "/developers/mcp" },
  { label: "Jobs", to: "/developers/jobs" },
] as const;

function DevelopersLayout() {
  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-8">
      <div>
        <h1 className="page-title">Developers</h1>
        <p className="page-subtitle mt-1">Connect AI assistants and other tools to Pine</p>
      </div>

      <PageTabs label="Developers">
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
