import { createFileRoute, Link, redirect, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { currentMonth } from "@pine/budget";
import { createBudgetAction, listBudgetsAction } from "@/entities/budget/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export const Route = createFileRoute("/_authed/dashboard")({
  loader: async () => {
    const budgets = await listBudgetsAction();
    const mine = budgets.find((b) => b.isMine);
    if (mine) throw redirect({ to: "/b/$budgetId/overview", params: { budgetId: mine.id } });
    return { budgets };
  },
  component: DashboardPage,
});

function DashboardPage() {
  const { budgets } = Route.useLoaderData();
  const router = useRouter();
  const [name, setName] = useState("My Budget");

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    const { id } = await createBudgetAction({ data: { name, firstMonth: currentMonth() } });
    router.navigate({ to: "/b/$budgetId", params: { budgetId: id } });
  };

  return (
    <div className="mx-auto max-w-lg space-y-6 px-6 py-16">
      <form onSubmit={create} className="space-y-4 card p-6">
        <h1 className="section-title">Create your budget</h1>
        <Input className="h-11 text-[14px]" value={name} onChange={(e) => setName(e.target.value)} required />
        <Button type="submit" size="lg" className="text-[14px] font-semibold">Create budget</Button>
      </form>
      {budgets.length > 0 && (
        <div className="space-y-2">
          <h2 className="text-[13px] font-semibold uppercase tracking-[0.08em] text-ink-3">Household budgets</h2>
          {budgets.map((b) => (
            <Link key={b.id} to="/b/$budgetId/overview" params={{ budgetId: b.id }} className="block rounded-xl border border-line p-4 text-[14px] font-semibold hover:bg-surface-2">
              {b.name} <span className="text-xs text-muted-foreground">· {b.owner.name}</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
