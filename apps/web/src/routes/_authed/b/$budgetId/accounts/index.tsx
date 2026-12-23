import { createFileRoute, getRouteApi } from "@tanstack/react-router";
import {
  getRegisterOptionsAction,
  listAccountsAction,
  listTransactionsAction,
} from "@/entities/budget/actions";
import { Register } from "@/components/budget/register";
import { AccountHeader } from "@/components/budget/account-header";
import z from "zod";

const budgetRoute = getRouteApi("/_authed/b/$budgetId");

const PAGE = 300;

export const Route = createFileRoute("/_authed/b/$budgetId/accounts/")({
  validateSearch: z.object({
    q: z.string().optional(),
    n: z.number().int().positive().optional(),
    unapproved: z.boolean().optional(),
    hideReconciled: z.boolean().optional(),
  }),
  loaderDeps: ({ search }) => ({ q: search.q, n: search.n, unapproved: search.unapproved, hideReconciled: search.hideReconciled }),
  loader: async ({ params, deps }) => {
    const budgetId = params.budgetId;
    const [accounts, transactions, options] = await Promise.all([
      listAccountsAction({ data: { budgetId } }),
      listTransactionsAction({
        data: { budgetId, q: deps.q, limit: deps.n, unapproved: deps.unapproved, hideReconciled: deps.hideReconciled },
      }),
      getRegisterOptionsAction({ data: { budgetId } }),
    ]);
    return { accounts, transactions, options };
  },
  component: AllAccountsPage,
});

function AllAccountsPage() {
  const { accounts, transactions, options } = Route.useLoaderData();
  const { budgetId } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const { budget } = budgetRoute.useLoaderData();
  const onBudget = accounts.filter((a) => a.onBudget && !a.closed);

  const onBudgetTotal = onBudget.reduce((s, a) => s + a.balance, 0);
  const cleared = onBudget.reduce((s, a) => s + a.cleared, 0);
  const uncleared = onBudget.reduce((s, a) => s + a.uncleared, 0);

  return (
    <div className="flex h-full min-h-0 flex-col p-3 md:p-4 md:pl-0">
      <AccountHeader
        title="All Accounts"
        meta={[{ label: `${onBudget.length} budget account${onBudget.length === 1 ? "" : "s"}` }]}
        stats={[
          { label: "Cleared Balance", value: cleared },
          { label: "Uncleared Balance", value: uncleared },
          { label: "Working Balance", value: onBudgetTotal },
        ]}
      />
      <Register
        budgetId={budgetId}
        accounts={accounts}
        page={transactions}
        options={options}
        canEdit={budget?.isMine ?? false}
        query={search.q ?? ""}
        onQueryChange={(q) => navigate({ search: (s) => ({ ...s, q: q || undefined, n: undefined }), replace: true })}
        onLoadMore={() => navigate({ search: (s) => ({ ...s, n: (s.n ?? PAGE) + PAGE }), replace: true, resetScroll: false })}
        filters={{ unapproved: !!search.unapproved, hideReconciled: !!search.hideReconciled }}
        onFiltersChange={(f) =>
          navigate({
            search: (s) => ({ ...s, unapproved: f.unapproved || undefined, hideReconciled: f.hideReconciled || undefined, n: undefined }),
            replace: true,
          })
        }
        unapprovedCount={accounts.reduce((s, a) => s + a.unapproved, 0)}
      />
    </div>
  );
}
