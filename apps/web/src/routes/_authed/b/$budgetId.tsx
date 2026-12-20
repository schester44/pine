import { createFileRoute, Outlet } from "@tanstack/react-router";
import { listAccountsAction, listBudgetsAction } from "@/entities/budget/actions";
import { title } from "@/lib/meta";

export const Route = createFileRoute("/_authed/b/$budgetId")({
  loader: async ({ params }) => {
    const [accounts, budgets] = await Promise.all([
      listAccountsAction({ data: { budgetId: params.budgetId } }),
      listBudgetsAction(),
    ]);
    const budget = budgets.find((b) => b.id === params.budgetId);
    return { accounts, budget, budgets };
  },
  head: ({ loaderData }) => ({ meta: [{ title: title(loaderData?.budget?.name) }] }),
  component: Outlet,
});
