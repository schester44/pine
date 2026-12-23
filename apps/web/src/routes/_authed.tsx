import { createFileRoute, Outlet, redirect, useParams } from "@tanstack/react-router";
import { fetchSession } from "@/lib/session";
import { listBudgetsAction } from "@/entities/budget/actions";
import { AppRail } from "@/components/shell/app-rail";
import { MobileBar } from "@/components/shell/mobile-bar";
import { getLastBudgetCookie, writeLastBudgetCookie } from "@/lib/last-budget";
import { useEffect, useState } from "react";

export const Route = createFileRoute("/_authed")({
  beforeLoad: async () => {
    const session = await fetchSession();

    if (!session) {
      throw redirect({ to: "/login" });
    }

    if (!session.organization) {
      throw redirect({ to: "/no-org" });
    }

    return { session };
  },
  loader: async () => ({ budgets: await listBudgetsAction(), lastBudgetId: getLastBudgetCookie() }),
  component: AuthedLayout,
});

function AuthedLayout() {
  const params = useParams({ strict: false }) as { budgetId?: string };
  const { budgets, lastBudgetId } = Route.useLoaderData();
  // Outside a budget, keep showing the one last opened (else your own).
  const [lastSeen, setLastSeen] = useState(lastBudgetId);
  useEffect(() => {
    if (!params.budgetId) return;
    setLastSeen(params.budgetId);
    writeLastBudgetCookie(params.budgetId);
  }, [params.budgetId]);
  const fallback = budgets.find((b) => b.id === lastSeen) ?? budgets.find((b) => b.isMine) ?? budgets[0];

  return (
    <div className="flex h-svh overflow-hidden bg-page text-[14px] text-ink">
      <AppRail budgetId={params.budgetId} fallbackBudgetId={fallback?.id} />
      <div className="flex min-w-0 flex-1 flex-col">
        <MobileBar
          budgetId={params.budgetId}
          fallbackBudgetId={fallback?.id}
          budgetName={budgets.find((b) => b.id === (params.budgetId ?? fallback?.id))?.name}
        />
        {/* `relative`: absolutely positioned helpers (e.g. Radix Select's hidden <select>) stay inside
            the scroll area instead of stretching the document and adding a second scrollbar. */}
        <main className="relative min-h-0 flex-1 overflow-y-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
