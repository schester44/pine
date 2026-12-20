// Investments and the Overview (accounts) dashboard. Holdings come from bank-sync snapshots
// (HoldingSnapshot, saved in bank-sync.ts); math lives in @pine/budget holdings.ts.
import { db } from "@pine/db";
import {
  addMonths,
  combineHoldings,
  currentMonth,
  dailyBalances,
  dailyValues,
  holdingActivity,
  holdingsValue,
  monthRange,
  type Holding,
  type Month,
  type NetWorthEntry,
} from "@pine/budget";
import { NotFoundError } from "@/lib/errors";
import { todayISO } from "@/lib/money";
import {
  fromDateOnly,
  getBudgetMonth,
  getReadableBudget,
  isCreditType,
  listAccounts,
  type Ctx,
} from "@pine/budget-server/budget-service";
import { getLoan, isLoanType, loanAccruals } from "@pine/budget-server/loans";
import { spendingByDay } from "./reports";

type SnapshotRow = { accountId: string; date: Date; takenAt: Date; value: number; holdings: unknown };

/** Latest snapshot per account and the last snapshot of each day (for charts and activity). */
function bucket(rows: SnapshotRow[]) {
  const latest = new Map<string, SnapshotRow>();
  const daily = new Map<string, Map<string, SnapshotRow>>();
  for (const r of rows) {
    const l = latest.get(r.accountId);
    if (!l || r.takenAt > l.takenAt) latest.set(r.accountId, r);
    const days = daily.get(r.accountId) ?? new Map<string, SnapshotRow>();
    const d = fromDateOnly(r.date);
    const prev = days.get(d);
    if (!prev || r.takenAt > prev.takenAt) days.set(d, r);
    daily.set(r.accountId, days);
  }
  return { latest, daily };
}

const holdingsOf = (r: SnapshotRow) => r.holdings as Holding[];

/** Ledger balances, including manual accounts without holdings snapshots. */
export async function getRetirementAccounts(ctx: Ctx, budgetId: string) {
  const accounts = await listAccounts(ctx, budgetId);
  return accounts
    .filter((a) => a.type === "INVESTMENT" && !a.closed)
    .map(({ id, name, balance }) => ({ id, name, balance }));
}

/** Every investment position across accounts, value history, and buys/sells between snapshots. */
export async function getInvestments(ctx: Ctx, budgetId: string) {
  await getReadableBudget(ctx, budgetId);
  const [accounts, rows] = await Promise.all([
    listAccounts(ctx, budgetId),
    db.holdingSnapshot.findMany({
      where: { budgetId, account: { deletedAt: null } },
      orderBy: { takenAt: "asc" },
      select: { accountId: true, date: true, takenAt: true, value: true, holdings: true },
    }),
  ]);
  const { latest, daily } = bucket(rows);
  const withHoldings = accounts.filter((a) => latest.has(a.id));

  const combined = combineHoldings(withHoldings.map((a) => ({ accountId: a.id, holdings: holdingsOf(latest.get(a.id)!) })));
  const total = holdingsValue(combined);
  const invested = combined.filter((h) => !h.cash);
  const cost = invested.every((h) => h.cost !== null) ? invested.reduce((s, h) => s + h.cost!, 0) : null;
  const costKnown = invested.filter((h) => h.cost !== null);

  const first = rows[0] ? fromDateOnly(rows[0].date) : null;
  const today = rows.at(-1) ? fromDateOnly(rows.at(-1)!.date) : null;
  const history =
    first && today
      ? dailyValues(
          withHoldings.map((a) => ({
            accountId: a.id,
            points: [...daily.get(a.id)!].map(([date, r]) => ({ date, value: r.value })),
          })),
          first,
          today,
        ).map((d) => ({ date: d.date, value: Object.values(d.values).reduce((s, v) => s + v, 0), byAccount: d.values }))
      : [];

  const activity = withHoldings
    .flatMap((a) =>
      holdingActivity(
        a.id,
        [...daily.get(a.id)!].map(([date, r]) => ({ date, holdings: holdingsOf(r) })),
      ),
    )
    .sort((x, y) => y.date.localeCompare(x.date) || y.value - x.value)
    .slice(0, 200);

  return {
    asOf: withHoldings.length ? new Date(Math.max(...[...latest.values()].map((r) => r.takenAt.getTime()))).toISOString() : null,
    total,
    cash: combined.filter((h) => h.cash).reduce((s, h) => s + h.value, 0),
    // Gain on positions with a known cost (the 401k fund has none).
    gain: costKnown.length ? costKnown.reduce((s, h) => s + h.value - h.cost!, 0) : null,
    gainBase: costKnown.reduce((s, h) => s + h.cost!, 0),
    costComplete: cost !== null,
    accounts: withHoldings.map((a) => {
      const snap = latest.get(a.id)!;
      return { id: a.id, name: a.name, value: snap.value, balance: a.balance, positions: holdingsOf(snap).length, asOf: snap.takenAt.toISOString() };
    }),
    holdings: combined,
    history,
    activity,
  };
}

/** Holdings tab on one account page. Null when the account has never reported holdings. */
export async function getAccountHoldings(ctx: Ctx, accountId: string) {
  const account = await db.budgetAccount.findFirst({ where: { id: accountId, deletedAt: null }, select: { id: true, budgetId: true } });
  if (!account) throw new NotFoundError("Account not found");
  await getReadableBudget(ctx, account.budgetId);
  const rows = await db.holdingSnapshot.findMany({
    where: { accountId },
    orderBy: { takenAt: "asc" },
    select: { accountId: true, date: true, takenAt: true, value: true, holdings: true },
  });
  if (rows.length === 0) return null;
  const { latest, daily } = bucket(rows);
  const snap = latest.get(accountId)!;
  const days = [...daily.get(accountId)!];
  return {
    asOf: snap.takenAt.toISOString(),
    total: snap.value,
    holdings: holdingsOf(snap),
    history: days.map(([date, r]) => ({ date, value: r.value })),
    activity: holdingActivity(accountId, days.map(([date, r]) => ({ date, holdings: holdingsOf(r) }))).slice(0, 100),
  };
}

// ─── Overview ───────────────────────────────────────────────────────────────

export type OverviewKind = "cash" | "credit" | "investments" | "property" | "loans";

const SYNC_STALE_MS = 2 * 86_400_000;

/**
 * The accounts dashboard: daily net worth, every open account grouped by kind with a year of
 * daily balances (sparklines and range changes are cut on the client), loan payoff details,
 * spending pace, and a short list of things that need doing.
 */
export async function getOverview(ctx: Ctx, budgetId: string) {
  await getReadableBudget(ctx, budgetId);
  const month = currentMonth();
  const today = todayISO();
  const [accounts, investments, spending, plan, rows, accruals, connections] = await Promise.all([
    listAccounts(ctx, budgetId),
    getInvestments(ctx, budgetId),
    spendingByDay(budgetId, `${addMonths(month, -12)}-01`, `${addMonths(month, 1)}-01`),
    getBudgetMonth(ctx, budgetId, month),
    db.transaction.groupBy({ by: ["accountId", "date"], where: { budgetId, deletedAt: null }, _sum: { amount: true } }),
    loanAccruals(budgetId),
    db.bankConnection.findMany({ where: { budgetId }, select: { lastSyncedAt: true, lastErrors: true } }),
  ]);
  const open = accounts.filter((a) => !a.closed);

  const kindOf = (a: (typeof open)[number]): OverviewKind =>
    a.onBudget
      ? isCreditType(a.type as never)
        ? "credit"
        : "cash"
      : isLoanType(a.type)
        ? "loans"
        : a.type === "INVESTMENT"
          ? "investments"
          : "property";

  // Daily balance of every account. Net worth goes back to the first transaction; per-account
  // series cover the last year (enough for 1M..1Y changes and sparklines).
  const entries: NetWorthEntry[] = rows.map((r) => ({ accountId: r.accountId, date: fromDateOnly(r.date), amount: r._sum.amount ?? 0 }));
  for (const [accountId, list] of accruals) for (const a of list) entries.push({ accountId, date: a.date, amount: a.amount });
  const first = entries.reduce((min, e) => (e.date < min ? e.date : min), today);
  const all = dailyBalances(open.map((a) => a.id), entries, first, today);
  const netWorthHistory = all.dates.map((date, i) => ({ date, value: open.reduce((s, a) => s + all.balances[a.id]![i]!, 0) }));
  const yearStart = Math.max(0, all.dates.length - 366);

  const groups: Record<OverviewKind, Array<{
    id: string;
    name: string;
    type: string;
    balance: number;
    history: number[];
    syncedAt: string | null;
    unapproved: number;
  }>> = { cash: [], credit: [], investments: [], property: [], loans: [] };
  for (const a of open) {
    const kind = kindOf(a);
    const history = all.balances[a.id]!.slice(yearStart);
    // Zero-balance accounts that haven't moved in 90 days are clutter here (they stay in the sidebar).
    if (a.balance === 0 && history.slice(-91).every((v) => v === 0)) continue;
    groups[kind].push({
      id: a.id,
      name: a.name,
      type: a.type,
      balance: a.balance,
      history,
      syncedAt: a.bankLink?.lastSyncedAt ?? null,
      unapproved: a.unapproved,
    });
  }
  for (const list of Object.values(groups)) list.sort((x, y) => Math.abs(y.balance) - Math.abs(x.balance));

  // Loans with terms get payoff details.
  const loans = await Promise.all(
    groups.loans.map(async (l) => {
      try {
        const loan = await getLoan(ctx, l.id);
        return {
          id: l.id,
          owed: loan.owed,
          original: loan.original,
          rate: loan.term ? loan.term.interestRate / 1000 : null,
          payment: loan.term?.minimumPayment ?? null,
          payoffMonth: loan.payoffMonth as Month | null,
        };
      } catch {
        return { id: l.id, owed: -l.balance, original: null, rate: null, payment: null, payoffMonth: null };
      }
    }),
  );

  // Things to do, most urgent first. Each links to where it gets fixed.
  type Todo = { kind: "sync" | "approve" | "overspent" | "assign"; text: string; detail?: string; amount?: number; to: "plan" | "accounts" | "bank-sync" };
  const todos: Todo[] = [];
  const syncErrors = connections.flatMap((c) => (c.lastErrors as string[] | null) ?? []);
  if (syncErrors.length) todos.push({ kind: "sync", text: "Bank sync needs attention", detail: syncErrors[0], to: "bank-sync" });
  const lastSync = connections.map((c) => c.lastSyncedAt?.getTime() ?? 0).reduce((m, t) => Math.max(m, t), 0);
  if (connections.length && !syncErrors.length && Date.now() - lastSync > SYNC_STALE_MS)
    todos.push({ kind: "sync", text: "Bank sync hasn't run in over 2 days", to: "bank-sync" });
  const unapproved = open.reduce((s, a) => s + a.unapproved, 0);
  if (unapproved) {
    const where = open.filter((a) => a.unapproved);
    todos.push({
      kind: "approve",
      text: `${unapproved} transaction${unapproved === 1 ? "" : "s"} to approve`,
      detail: where.map((a) => `${a.name} (${a.unapproved})`).join(", "),
      to: "accounts",
    });
  }
  const overspent = plan.groups.flatMap((g) => g.categories).filter((c) => !c.hidden && c.available < 0);
  if (overspent.length) {
    const total = overspent.reduce((s, c) => s - c.available, 0);
    todos.push({
      kind: "overspent",
      text: `${overspent.length} categor${overspent.length === 1 ? "y" : "ies"} overspent`,
      detail: `${overspent.slice(0, 3).map((c) => c.name).join(", ")}${overspent.length > 3 ? "…" : ""}`,
      amount: -total,
      to: "plan",
    });
  }
  if (plan.summary.readyToAssign !== 0)
    todos.push({
      kind: "assign",
      text: plan.summary.readyToAssign > 0 ? "Money waiting to be assigned" : "Assigned more than you have",
      amount: plan.summary.readyToAssign,
      to: "plan",
    });

  return {
    month,
    today,
    spendingByDay: spending,
    netWorthHistory,
    groups,
    loans,
    todos,
    readyToAssign: plan.summary.readyToAssign,
    emergencyFund: {
      historyMonths: monthRange(
        plan.budget.firstMonth > addMonths(month, -12) ? plan.budget.firstMonth : addMonths(month, -12),
        addMonths(month, -1),
      ).length,
      groups: plan.groups
        .map((g) => ({
          id: g.id,
          name: g.name,
          categories: g.categories.filter((c) => c.kind === "NORMAL").map((c) => ({
            id: c.id,
            name: c.name,
            hidden: c.hidden,
            available: c.available,
            spent: c.spendingHistory?.longer.total ?? 0,
          })),
        }))
        .filter((g) => g.categories.length > 0),
    },
    investments: {
      total: investments.total,
      gain: investments.gain,
      gainBase: investments.gainBase,
    },
    lastSync: lastSync ? new Date(lastSync).toISOString() : null,
  };
}
