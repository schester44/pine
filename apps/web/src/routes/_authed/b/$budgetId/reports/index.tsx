import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_authed/b/$budgetId/reports/")({
  beforeLoad: ({ params }) => {
    throw redirect({ to: "/b/$budgetId/reports/spending-breakdown", params });
  },
});
