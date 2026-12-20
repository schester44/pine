// Reports (YNAB's "Reflect"). Read-only; math lives in @pine/budget.
import { db } from "@pine/db";
import {
  addMonths,
  ageOfMoneyAt,
  ageOfMoneyByMonth,
  currentMonth,
  monthEndBalances,
  monthOf,
  outflowAges,
  savingsRate,
  SAVINGS_RATE_LOOKBACK,
  type AomLine,
  type NetWorthEntry,
  type SavingsLine,
} from "@pine/budget";
import { fromDateOnly, getReadableBudget, isCreditType, toDateOnly, type Ctx } from "@pine/budget-server/budget-service";
import { isLoanType, loanAccruals } from "@pine/budget-server/loans";

/** Age of Money now, plus one point per month for the last `months` months (ending this month). */
export async function getAgeOfMoney(ctx: Ctx, budgetId: string, today: string, months = 24) {
  await getReadableBudget(ctx, budgetId);
  const [accounts, transactions] = await Promise.all([
    db.budgetAccount.findMany({ where: { budgetId, deletedAt: null }, select: { id: true, onBudget: true, type: true } }),
    // All entered transactions, approved or not: money moved either way (matches YNAB's number).
    db.transaction.findMany({
      where: { budgetId, deletedAt: null },
      select: {
        id: true,
        accountId: true,
        date: true,
        amount: true,
        transferAccountId: true,
        subtransactions: { where: { deletedAt: null }, select: { amount: true, transferAccountId: true } },
      },
    }),
  ]);

  const lines: AomLine[] = [];
  for (const t of transactions) {
    const date = fromDateOnly(t.date);
    const parts = t.subtransactions.length > 0 ? t.subtransactions : [t];
    for (const p of parts) {
      lines.push({ txnId: t.id, accountId: t.accountId, date, amount: p.amount, transferAccountId: p.transferAccountId });
    }
  }

  const ages = outflowAges(
    accounts.map((a) => ({ id: a.id, onBudget: a.onBudget, isCredit: isCreditType(a.type) })),
    lines,
  );
  const current = ageOfMoneyAt(ages, today);
  return {
    current: current === null ? null : Math.round(current),
    points: ageOfMoneyByMonth(ages, addMonths(monthOf(today), -(months - 1)), today),
  };
}

// ─── Savings Rate ───────────────────────────────────────────────────────────

export async function getSavingsRate(ctx: Ctx, budgetId: string, today: string) {
  await getReadableBudget(ctx, budgetId);
  const lineFields = {
    amount: true,
    transferAccountId: true,
    category: { select: { kind: true } },
    payee: { select: { name: true } },
  } as const;
  const [accounts, transactions] = await Promise.all([
    db.budgetAccount.findMany({ where: { budgetId, deletedAt: null }, select: { id: true, type: true, onBudget: true } }),
    db.transaction.findMany({
      where: {
        budgetId,
        deletedAt: null,
        approved: true,
        account: { onBudget: true, deletedAt: null },
        date: { gte: toDateOnly(`${addMonths(monthOf(today), -SAVINGS_RATE_LOOKBACK)}-01`), lte: toDateOnly(today) },
      },
      select: {
        accountId: true,
        date: true,
        ...lineFields,
        subtransactions: { where: { deletedAt: null }, select: lineFields },
      },
    }),
  ]);
  const lines: SavingsLine[] = [];
  for (const t of transactions) {
    const date = fromDateOnly(t.date);
    for (const p of t.subtransactions.length > 0 ? t.subtransactions : [t]) {
      lines.push({
        date,
        accountId: t.accountId,
        amount: p.amount,
        categoryKind: p.category?.kind ?? null,
        payee: p.payee?.name ?? t.payee?.name ?? null,
        transferAccountId: p.transferAccountId,
      });
    }
  }
  return savingsRate(accounts, lines, today);
}

// ─── Spending by day ────────────────────────────────────────────────────────

/**
 * Spending per date ("YYYY-MM-DD" → cents) from `from` up to, not including, `to`. Same rules as
 * the Spending reports: approved lines in the user's own categories, refunds subtract, split parts
 * by their own category. Feeds the Overview Spending card and the Plan header chart.
 */
export async function spendingByDay(budgetId: string, from: string, to: string): Promise<Record<string, number>> {
  const rows = await db.$queryRaw<Array<{ date: Date; spent: bigint }>>`
    SELECT t.date, -SUM(COALESCE(s.amount, t.amount))::bigint AS spent
    FROM transactions t
    LEFT JOIN subtransactions s ON s.transaction_id = t.id AND s.deleted_at IS NULL
    JOIN categories c ON c.id = COALESCE(s.category_id, t.category_id) AND c.kind = 'NORMAL'
    WHERE t.budget_id = ${budgetId}::uuid AND t.deleted_at IS NULL AND t.approved
      AND t.date >= ${from}::date AND t.date < ${to}::date
    GROUP BY 1`;
  return Object.fromEntries(rows.map((r) => [fromDateOnly(r.date), Number(r.spent)]));
}

/** This month's and last month's spending per day, for the Plan header chart. */
export async function getMonthSpending(ctx: Ctx, budgetId: string, month: string) {
  await getReadableBudget(ctx, budgetId);
  return spendingByDay(budgetId, `${addMonths(month, -1)}-01`, `${addMonths(month, 1)}-01`);
}

// ─── Net Worth ──────────────────────────────────────────────────────────────

export type AccountGroup = "cash" | "credit" | "loans" | "tracking";

const groupOf = (a: { onBudget: boolean; type: string }): AccountGroup =>
  a.onBudget ? (isCreditType(a.type as never) ? "credit" : "cash") : isLoanType(a.type) ? "loans" : "tracking";

/**
 * Every account's balance at the end of every month, from the first transaction through this
 * month. The client picks the accounts and the date range, so filtering needs no round trip.
 * Loan interest/escrow (computed on read, see loans.ts) is included, like account balances.
 */
export async function getNetWorth(ctx: Ctx, budgetId: string) {
  await getReadableBudget(ctx, budgetId);
  const [accounts, rows, accruals] = await Promise.all([
    db.budgetAccount.findMany({
      where: { budgetId, deletedAt: null },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      select: { id: true, name: true, type: true, onBudget: true, closed: true },
    }),
    db.transaction.groupBy({ by: ["accountId", "date"], where: { budgetId, deletedAt: null }, _sum: { amount: true } }),
    loanAccruals(budgetId),
  ]);

  const entries: NetWorthEntry[] = rows.map((r) => ({ accountId: r.accountId, date: fromDateOnly(r.date), amount: r._sum.amount ?? 0 }));
  for (const [accountId, list] of accruals) for (const a of list) entries.push({ accountId, date: a.date, amount: a.amount });

  const to = currentMonth();
  const first = entries.reduce<string | null>((min, e) => (min === null || e.date < min ? e.date : min), null);
  const from = first ? monthOf(first) : to;
  const months = monthEndBalances(
    accounts.map((a) => a.id),
    entries,
    from < to ? from : to,
    to,
  );
  return {
    accounts: accounts.map((a) => ({ id: a.id, name: a.name, closed: a.closed, group: groupOf(a) })),
    months,
  };
}

// ─── Spending ───────────────────────────────────────────────────────────────

/**
 * Spending per category, account and month: approved categorized outflows minus refunds, in the
 * user's own categories (not Ready to Assign or card payments). Split parts count under their
 * own category. Positive = spent. The client filters and groups.
 */
export async function getSpending(ctx: Ctx, budgetId: string) {
  await getReadableBudget(ctx, budgetId);
  const [accounts, groups, rows, income] = await Promise.all([
    db.budgetAccount.findMany({
      where: { budgetId, deletedAt: null },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      select: { id: true, name: true, type: true, onBudget: true, closed: true },
    }),
    db.categoryGroup.findMany({
      where: { budgetId, deletedAt: null },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      select: {
        id: true,
        name: true,
        hidden: true,
        categories: {
          where: { kind: "NORMAL" },
          orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
          select: { id: true, name: true, hidden: true, deletedAt: true },
        },
      },
    }),
    db.$queryRaw<
      Array<{ month: string; account_id: string; category_id: string; spent: bigint; outflows: bigint; largest: bigint; largest_payee: string | null }>
    >`
      SELECT to_char(t.date, 'YYYY-MM') AS month, t.account_id, COALESCE(s.category_id, t.category_id) AS category_id,
             -SUM(COALESCE(s.amount, t.amount))::bigint AS spent,
             COUNT(*) FILTER (WHERE COALESCE(s.amount, t.amount) < 0)::bigint AS outflows,
             -LEAST(MIN(COALESCE(s.amount, t.amount)), 0)::bigint AS largest,
             (ARRAY_AGG(p.name ORDER BY COALESCE(s.amount, t.amount)))[1] AS largest_payee
      FROM transactions t
      LEFT JOIN subtransactions s ON s.transaction_id = t.id AND s.deleted_at IS NULL
      LEFT JOIN payees p ON p.id = COALESCE(s.payee_id, t.payee_id)
      JOIN categories c ON c.id = COALESCE(s.category_id, t.category_id) AND c.kind = 'NORMAL'
      WHERE t.budget_id = ${budgetId}::uuid AND t.deleted_at IS NULL AND t.approved
      GROUP BY 1, 2, 3`,
    // Income (Income v Expense): approved inflows to Ready to Assign, per month × account × payee.
    // Starting balances are opening money, not income, so they are left out.
    db.$queryRaw<Array<{ month: string; account_id: string; payee_id: string | null; payee: string | null; amount: bigint }>>`
      SELECT to_char(t.date, 'YYYY-MM') AS month, t.account_id, p.id AS payee_id, p.name AS payee,
             SUM(COALESCE(s.amount, t.amount))::bigint AS amount
      FROM transactions t
      LEFT JOIN subtransactions s ON s.transaction_id = t.id AND s.deleted_at IS NULL
      LEFT JOIN payees p ON p.id = COALESCE(s.payee_id, t.payee_id)
      JOIN categories c ON c.id = COALESCE(s.category_id, t.category_id) AND c.kind = 'READY_TO_ASSIGN'
      WHERE t.budget_id = ${budgetId}::uuid AND t.deleted_at IS NULL AND t.approved
        AND COALESCE(p.name, '') <> 'Starting Balance'
      GROUP BY 1, 2, 3, 4`,
  ]);

  const used = new Set(rows.map((r) => r.category_id));
  return {
    accounts: accounts.map((a) => ({ id: a.id, name: a.name, closed: a.closed, group: groupOf(a) })),
    // Deleted categories still show if they have spending, so totals stay right.
    groups: groups
      .map((g) => ({
        id: g.id,
        name: g.name,
        hidden: g.hidden,
        categories: g.categories
          .filter((c) => !c.deletedAt || used.has(c.id))
          .map((c) => ({ id: c.id, name: c.name, hidden: c.hidden || g.hidden, deleted: !!c.deletedAt })),
      }))
      .filter((g) => g.categories.length > 0),
    rows: rows.map((r) => ({
      month: r.month,
      accountId: r.account_id,
      categoryId: r.category_id,
      spent: Number(r.spent),
      outflows: Number(r.outflows),
      largest: Number(r.largest),
      largestPayee: r.largest_payee,
    })),
    income: income.map((r) => ({ month: r.month, accountId: r.account_id, payeeId: r.payee_id, amount: Number(r.amount) })),
    payees: Object.fromEntries(income.map((r) => [r.payee_id ?? "", r.payee ?? "(no payee)"])) as Record<string, string>,
    currentMonth: currentMonth(),
  };
}

/**
 * The transactions behind a spending number (drill-down from Spending Breakdown): approved lines
 * in the given categories and months, minus excluded accounts. Split parts are listed on their own.
 */
export async function listSpendingTransactions(
  ctx: Ctx,
  input: { budgetId: string; categoryIds: string[]; from: string; to: string; excludedAccountIds: string[] },
) {
  await getReadableBudget(ctx, input.budgetId);
  const start = `${input.from}-01`;
  const end = `${addMonths(input.to, 1)}-01`;
  const rows = await db.$queryRaw<
    Array<{ id: string; date: Date; account: string; payee: string | null; category: string; memo: string | null; amount: number }>
  >`
    SELECT t.id, t.date, a.name AS account, p.name AS payee, c.name AS category,
           COALESCE(s.memo, t.memo) AS memo, COALESCE(s.amount, t.amount) AS amount
    FROM transactions t
    LEFT JOIN subtransactions s ON s.transaction_id = t.id AND s.deleted_at IS NULL
    JOIN budget_accounts a ON a.id = t.account_id
    LEFT JOIN payees p ON p.id = COALESCE(s.payee_id, t.payee_id)
    JOIN categories c ON c.id = COALESCE(s.category_id, t.category_id)
    WHERE t.budget_id = ${input.budgetId}::uuid AND t.deleted_at IS NULL AND t.approved
      AND COALESCE(s.category_id, t.category_id) = ANY(${input.categoryIds}::uuid[])
      AND NOT (t.account_id = ANY(${input.excludedAccountIds}::uuid[]))
      AND t.date >= ${start}::date AND t.date < ${end}::date
    ORDER BY t.date DESC, COALESCE(s.amount, t.amount)
    LIMIT 2000`;
  return rows.map((r) => ({ ...r, date: fromDateOnly(r.date) }));
}
