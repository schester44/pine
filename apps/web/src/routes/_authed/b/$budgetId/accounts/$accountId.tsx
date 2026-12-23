import { createFileRoute, getRouteApi, Link, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import {
  getRegisterOptionsAction,
  listAccountsAction,
  getLoanAction,
  getAccountHoldingsAction,
  listTransactionsAction,
  updateAccountAction,
} from "@/entities/budget/actions";
import { LoanView } from "@/components/budget/loan-view";
import z from "zod";

const PAGE = 300;
const LOAN_TYPES = ["MORTGAGE", "AUTO_LOAN", "STUDENT_LOAN", "PERSONAL_LOAN", "OTHER_LOAN", "OTHER_LIABILITY"];
import { Register } from "@/components/budget/register";
import { ACCOUNT_TYPE_LABELS, money } from "@/lib/money";
import { AccountHeader, type HeaderPill } from "@/components/budget/account-header";
import { Archive, Banknote, Circle, CircleCheck, CreditCard, FileUp, Landmark, Lock, PiggyBank, RefreshCw, Wallet } from "lucide-react";
import { useMoney } from "@/components/budget/demo-mode";
import { cn } from "@/lib/utils";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { ImportDialog } from "@/components/budget/import-dialog";
import { ReconcileDialog } from "@/components/budget/reconcile-dialog";
import { PageTabButton, PageTabs } from "@/components/ui/page-tabs";
import { ActivityList, Gain, HoldingsTable, RangePicker, sliceRange, ValueChart, type Range } from "@/components/investments/investment-parts";

const budgetRoute = getRouteApi("/_authed/b/$budgetId");

export const Route = createFileRoute("/_authed/b/$budgetId/accounts/$accountId")({
  validateSearch: z.object({
    q: z.string().optional(),
    n: z.number().int().positive().optional(),
    unapproved: z.boolean().optional(),
    hideReconciled: z.boolean().optional(),
    tab: z.enum(["holdings", "transactions"]).optional(),
  }),
  loaderDeps: ({ search }) => ({ q: search.q, n: search.n, unapproved: search.unapproved, hideReconciled: search.hideReconciled }),
  loader: async ({ params, deps }) => {
    const { budgetId, accountId } = params;
    const accountsFirst = await listAccountsAction({ data: { budgetId } });
    const acct = accountsFirst.find((a) => a.id === accountId);
    if (acct && LOAN_TYPES.includes(acct.type)) {
      return { kind: "loan" as const, loan: await getLoanAction({ data: { accountId } }) };
    }
    const [transactions, options, holdings] = await Promise.all([
      listTransactionsAction({
        data: { budgetId, accountId, q: deps.q, limit: deps.n, unapproved: deps.unapproved, hideReconciled: deps.hideReconciled },
      }),
      getRegisterOptionsAction({ data: { budgetId } }),
      acct?.type === "INVESTMENT" ? getAccountHoldingsAction({ data: { accountId } }) : Promise.resolve(null),
    ]);
    return { kind: "register" as const, accounts: accountsFirst, transactions, options, holdings };
  },
  component: AccountPage,
});

function AccountPage() {
  const data = Route.useLoaderData();
  if (data.kind === "loan") return <LoanView loan={data.loan} />;
  return <RegisterPage {...data} />;
}

function RegisterPage({
  accounts,
  transactions,
  options,
  holdings,
}: {
  holdings: Awaited<ReturnType<typeof getAccountHoldingsAction>>;
  accounts: Awaited<ReturnType<typeof listAccountsAction>>;
  transactions: Awaited<ReturnType<typeof listTransactionsAction>>;
  options: Awaited<ReturnType<typeof getRegisterOptionsAction>>;
}) {
  const { budgetId, accountId } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const { budget } = budgetRoute.useLoaderData();
  const router = useRouter();
  const [dialog, setDialog] = useState<"import" | "reconcile" | null>(null);
  const account = accounts.find((a) => a.id === accountId);
  const tab = holdings ? (search.tab ?? "holdings") : "transactions";
  const canEdit = budget?.isMine ?? false;
  if (!account) return <div className="p-6">Account not found.</div>;

  const rename = async () => {
    const name = prompt("Account name", account.name);
    if (!name || name === account.name) return;
    await updateAccountAction({ data: { accountId, name } });
    router.invalidate();
  };
  const toggleClosed = async () => {
    if (!account.closed && account.balance !== 0 && !confirm("This account has a non-zero balance. Close anyway?")) return;
    await updateAccountAction({ data: { accountId, closed: !account.closed } });
    router.invalidate();
  };

  return (
    <div className="flex h-full min-h-0 flex-col p-3 md:p-4 md:pl-0">
      <AccountHeader
        title={account.name}
        meta={[
          { icon: <TypeIcon type={account.type} />, label: ACCOUNT_TYPE_LABELS[account.type] },
          { label: account.onBudget ? "Budget account" : "Tracking account" },
          ...(account.closed ? [{ icon: <Archive className="size-3.5" />, label: "Closed" }] : []),
          ...(account.bankLink ? [{ label: <BankLinkMeta budgetId={budgetId} account={account} /> }] : []),
          {
            icon: <Lock className="size-3.5" />,
            label: account.lastReconciledAt ? `Reconciled ${timeAgo(new Date(account.lastReconciledAt))}` : "Never reconciled",
            title: account.lastReconciledAt ? new Date(account.lastReconciledAt).toLocaleString() : undefined,
          },
        ]}
        // The Holdings tab shows the account's value itself; the balance equation is for the register.
        stats={
          tab === "holdings"
            ? []
            : [
                { label: "Cleared Balance", value: account.cleared, icon: <CircleCheck className="size-3.5" /> },
                { label: "Uncleared Balance", value: account.uncleared, icon: <Circle className="size-3.5" /> },
                { label: "Working Balance", value: account.balance },
              ]
        }
        pills={paymentPills(account)}
        primary={canEdit && !account.closed ? { label: "Reconcile", onClick: () => setDialog("reconcile") } : undefined}
        actions={
          canEdit
            ? [
                { label: "Rename account", onSelect: rename },
                { label: account.closed ? "Reopen account" : "Close account", onSelect: toggleClosed, destructive: !account.closed },
              ]
            : undefined
        }
      />
      {holdings && (
        <PageTabs label="Account view" className="mb-3">
          {(["holdings", "transactions"] as const).map((t) => (
            <PageTabButton
              key={t}
              active={tab === t}
              onClick={() => navigate({ search: (s) => ({ ...s, tab: t === "holdings" ? undefined : t }), replace: true })}
              className="capitalize"
            >
              {t}
            </PageTabButton>
          ))}
        </PageTabs>
      )}
      {holdings && tab === "holdings" ? (
        <AccountHoldings holdings={holdings} />
      ) : (
      <Register
        budgetId={budgetId}
        accountId={accountId}
        accounts={accounts}
        page={transactions}
        options={options}
        canEdit={canEdit && !account.closed}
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
        unapprovedCount={account.unapproved}
        toolbarActions={
          account.closed ? [] : [{ label: "File import", icon: <FileUp className="size-4" />, onClick: () => setDialog("import") }]
        }
      />
      )}
      <ImportDialog accountId={accountId} accountName={account.name} open={dialog === "import"} onOpenChange={(o) => setDialog(o ? "import" : null)} />
      <ReconcileDialog account={account} open={dialog === "reconcile"} onOpenChange={(o) => setDialog(o ? "reconcile" : null)} />
    </div>
  );
}

type AccountRow = Awaited<ReturnType<typeof listAccountsAction>>[number];

function TypeIcon({ type }: { type: string }) {
  const cls = "size-3.5";
  if (type === "CREDIT_CARD" || type === "LINE_OF_CREDIT") return <CreditCard className={cls} />;
  if (type === "SAVINGS") return <PiggyBank className={cls} />;
  if (type === "CASH") return <Banknote className={cls} />;
  if (type === "CHECKING") return <Landmark className={cls} />;
  return <Wallet className={cls} />;
}

/** Card accounts: this month's credit overspending and the money set aside to pay the card. */
function paymentPills(account: AccountRow): HeaderPill[] | undefined {
  const p = account.payment;
  if (!p) return undefined;
  const month = new Date().toLocaleDateString("en-US", { month: "short" });
  const debt = Math.max(0, -account.balance);
  const pills: HeaderPill[] = [];
  if (p.overspent > 0) {
    pills.push({
      label: `Overspending (${month})`,
      value: p.overspent,
      tone: "warn",
      help: "Card purchases this month that no category covered. They add to the card balance without money set aside to pay them.",
    });
  }
  const short = p.available < debt;
  pills.push({
    label: "Payment",
    value: p.available,
    tone: p.available < 0 ? "neg" : short ? "warn" : debt === 0 && p.available === 0 ? "neutral" : "pos",
    alert: short || p.available < 0,
    help: short
      ? `Available in the payment category. That is ${money(debt - p.available)} less than the ${money(debt)} balance owed.`
      : "Available in the payment category to pay this card.",
  });
  return pills;
}

function timeAgo(d: Date) {
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000);
  if (days < 1) return "today";
  if (days === 1) return "yesterday";
  if (days < 30) return `${days} days ago`;
  const months = Math.round(days / 30.4);
  if (months < 12) return `${months} month${months === 1 ? "" : "s"} ago`;
  const years = Math.round(months / 12);
  return `${years} year${years === 1 ? "" : "s"} ago`;
}

/**
 * "Connected" in the account header. Hovering shows the bank, last sync and whether the cleared
 * balance matches the bank; clicking opens Bank Sync. The dot turns red when the balances differ.
 */
function BankLinkMeta({
  budgetId,
  account,
}: {
  budgetId: string;
  account: Awaited<ReturnType<typeof listAccountsAction>>[number];
}) {
  const money = useMoney();
  const l = account.bankLink!;
  const diff = l.mode === "transactions" && l.bankBalance !== null && l.lastSyncedAt ? l.bankBalance - account.cleared : null;
  const off = diff !== null && diff !== 0;
  return (
    <HoverCard>
      <HoverCardTrigger asChild>
        <Link to="/b/$budgetId/bank-sync" params={{ budgetId }} className="flex items-center gap-1.5 hover:text-ink">
          <span className={cn("size-1.5 rounded-full", off ? "bg-neg" : "bg-brand")} />
          Connected
        </Link>
      </HoverCardTrigger>
      <HoverCardContent className="w-72 p-0 text-[13px]">
        <div className="flex items-center gap-2.5 border-b border-line px-4 py-3">
          <RefreshCw className="size-4 shrink-0 text-ink-3" />
          <div className="min-w-0">
            <div className="truncate font-semibold">{l.institution ?? "Bank"}</div>
            <div className="truncate text-[12px] text-ink-3">{l.name}</div>
          </div>
        </div>
        <dl className="space-y-1.5 px-4 py-3">
          <div className="flex justify-between gap-4">
            <dt className="text-ink-3">Last synced</dt>
            <dd title={l.lastSyncedAt ? new Date(l.lastSyncedAt).toLocaleString() : undefined}>
              {l.lastSyncedAt ? timeAgoShort(l.lastSyncedAt) : "Never"}
            </dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-ink-3">Syncs</dt>
            <dd>{l.mode === "transactions" ? "Transactions" : "Balance only"}</dd>
          </div>
          {l.bankBalance !== null && (
            <div className="flex justify-between gap-4">
              <dt className="text-ink-3">Bank balance</dt>
              <dd className="tabular-nums">{money(l.bankBalance)}</dd>
            </div>
          )}
          {diff !== null && (
            <div className="flex justify-between gap-4">
              <dt className="text-ink-3">Pine cleared</dt>
              <dd className="tabular-nums">{money(account.cleared)}</dd>
            </div>
          )}
        </dl>
        {diff !== null && (
          <div
            className={cn(
              "border-t border-line px-4 py-2.5 font-semibold",
              off ? "bg-neg-soft text-neg-soft-ink" : "text-brand-strong",
            )}
          >
            {off ? `Off by ${money(Math.abs(diff))}` : "Matches bank"}
          </div>
        )}
      </HoverCardContent>
    </HoverCard>
  );
}

function timeAgoShort(iso: string) {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

function AccountHoldings({ holdings: h }: { holdings: NonNullable<Awaited<ReturnType<typeof getAccountHoldingsAction>>> }) {
  const money = useMoney();
  const [range, setRange] = useState<Range>("3m");
  const points = sliceRange(h.history, range);
  const change = points.length > 1 ? points.at(-1)!.value - points[0]!.value : null;
  const invested = h.holdings.filter((x) => !x.cash && x.cost !== null);
  const gain = invested.length ? invested.reduce((s, x) => s + x.value - x.cost!, 0) : null;
  const base = invested.reduce((s, x) => s + x.cost!, 0);
  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pb-4">
      <section className="card px-6 py-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex flex-wrap gap-x-10 gap-y-3">
            <div>
              <div className="text-[13px] text-ink-2">Holdings value</div>
              <div className="text-[28px] font-extrabold tabular-nums tracking-tight">{money(h.total)}</div>
            </div>
            {change !== null && (
              <div>
                <div className="text-[13px] text-ink-2">Change</div>
                <div className="mt-1.5 text-[16px] font-semibold"><Gain value={change} base={points[0]!.value} /></div>
              </div>
            )}
            {gain !== null && (
              <div>
                <div className="text-[13px] text-ink-2">Unrealized gain</div>
                <div className="mt-1.5 text-[16px] font-semibold"><Gain value={gain} base={base} /></div>
              </div>
            )}
          </div>
          <div className="flex flex-col items-end gap-2">
            <RangePicker value={range} onChange={setRange} />
            <span className="text-[11px] text-ink-3">As of {new Date(h.asOf).toLocaleString()}</span>
          </div>
        </div>
        <div className="mt-4">
          <ValueChart points={points} height={220} />
        </div>
      </section>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section className="card overflow-hidden">
          <h2 className="border-b border-line px-5 py-3.5 text-[15px] font-bold">Positions</h2>
          <HoldingsTable holdings={h.holdings} total={h.total} />
        </section>
        <section className="card self-start overflow-hidden">
          <h2 className="border-b border-line px-5 py-3.5 text-[15px] font-bold">Activity</h2>
          <ActivityList items={h.activity} />
        </section>
      </div>
    </div>
  );
}
