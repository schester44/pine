import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/_authed/settings")({
  component: SettingsLayout,
});

function SettingsLayout() {
  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-8">
      <div>
        <h1 className="page-title">Settings</h1>
        <p className="page-subtitle mt-1">Who is in your household, and what they can see and change</p>
      </div>
      <Outlet />
    </div>
  );
}
