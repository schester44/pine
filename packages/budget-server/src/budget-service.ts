// Server-only budget, account and ledger operations.
import { db, type AccountType, type Prisma } from "@pine/db";
import {
  addMonths,
  categorySpendingHistory,
  computeBudget,
  currentMonth,
  type TargetSpec,
  dateToMonth,
  monthToDate,
  type EngineInput,
  type Month,
  searchTokens,
  tokenMatches,
} from "@pine/budget";
import { NotFoundError, ValidationError } from "./errors";
import { getReadableBudget, getWritableBudget, type Ctx } from "./access";
import * as history from "./history";
import { record, type Recorder } from "./history";

export { getReadableBudget, getWritableBudget, type Ctx } from "./access";

type Tx = Prisma.TransactionClient;

type ClearedStatus = "UNCLEARED" | "CLEARED" | "RECONCILED";

const centsFmt = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const formatCents = (c: number) => centsFmt.format(Math.abs(c) / 100);

const CREDIT_TYPES: AccountType[] = ["CREDIT_CARD", "LINE_OF_CREDIT"];
export const isCreditType = (t: AccountType) => CREDIT_TYPES.includes(t);

export function toDateOnly(date: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ValidationError("Invalid date");
  return new Date(`${date}T00:00:00.000Z`);
}
export const fromDateOnly = (d: Date) => d.toISOString().slice(0, 10);

export async function listBudgets(ctx: Ctx) {
  return db.budget.findMany({
    where: { organizationId: ctx.organizationId, deletedAt: null },
    include: { owner: { select: { id: true, name: true } } },
    orderBy: { createdAt: "asc" },
  });
}

/**
 * Soft-delete a budget (owner only). Every budget query filters `deletedAt: null`, so it disappears
 * everywhere and scheduled bank sync skips it. Not in undo history; restore by clearing deleted_at.
 */
export async function deleteBudget(ctx: Ctx, budgetId: string) {
  await getWritableBudget(ctx, budgetId);
  await db.budget.update({ where: { id: budgetId }, data: { deletedAt: new Date() } });
}

// ─── Undo / redo ────────────────────────────────────────────────────────────

export async function undoLast(ctx: Ctx, budgetId: string) {
  await getWritableBudget(ctx, budgetId);
  return history.undo(budgetId);
}

export async function redoLast(ctx: Ctx, budgetId: string) {
  await getWritableBudget(ctx, budgetId);
  return history.redo(budgetId);
}

export async function getHistory(ctx: Ctx, budgetId: string) {
  const budget = await getReadableBudget(ctx, budgetId);
  if (budget.ownerId !== ctx.userId) return { undoLabel: null, redoLabel: null, recent: [] };
  return history.historyState(budgetId);
}

// ─── Creation ───────────────────────────────────────────────────────────────

export async function createBudget(ctx: Ctx, name: string, firstMonth: Month) {
  return db.$transaction(async (tx) => {
    const budget = await tx.budget.create({
      data: {
        organizationId: ctx.organizationId,
        ownerId: ctx.userId,
        name,
        firstMonth: monthToDate(firstMonth),
      },
    });
    const internal = await tx.categoryGroup.create({
      data: { budgetId: budget.id, name: "Internal", isSystem: true, sortOrder: -2 },
    });
    await tx.category.create({
      data: {
        budgetId: budget.id,
        groupId: internal.id,
        name: "Ready to Assign",
        kind: "READY_TO_ASSIGN",
      },
    });
    await tx.categoryGroup.create({
      data: { budgetId: budget.id, name: "Credit Card Payments", isSystem: true, sortOrder: -1 },
    });
    await tx.payee.create({ data: { budgetId: budget.id, name: "Starting Balance" } });
    return budget;
  });
}

export async function createAccount(
  ctx: Ctx,
  input: {
    budgetId: string;
    name: string;
    type: AccountType;
    onBudget: boolean;
    balance: number; // cents, as shown by the bank (credit card debt is negative)
    date: string;
  },
) {
  await getWritableBudget(ctx, input.budgetId);
  return record(ctx, input.budgetId, `Add account ${input.name}`, async (tx, r) => {
    const count = await tx.budgetAccount.count({ where: { budgetId: input.budgetId } });
    const account = await tx.budgetAccount.create({
      data: {
        id: await r.newId("budgetAccount"),
        budgetId: input.budgetId,
        name: input.name,
        type: input.type,
        onBudget: input.onBudget,
        sortOrder: count,
      },
    });
    await tx.payee.create({
      data: {
        id: await r.newId("payee"),
        budgetId: input.budgetId,
        name: `Transfer : ${input.name}`,
        transferAccountId: account.id,
      },
    });

    if (input.onBudget && isCreditType(input.type)) {
      const group = await tx.categoryGroup.findFirstOrThrow({
        where: { budgetId: input.budgetId, isSystem: true, name: "Credit Card Payments" },
      });
      await tx.category.create({
        data: {
          id: await r.newId("category"),
          budgetId: input.budgetId,
          groupId: group.id,
          name: input.name,
          kind: "CREDIT_CARD_PAYMENT",
          linkedAccountId: account.id,
          sortOrder: count,
        },
      });
    }

    if (input.balance !== 0) {
      const startingPayee = await tx.payee.findFirst({
        where: { budgetId: input.budgetId, name: "Starting Balance", transferAccountId: null },
      });
      // Cash accounts: the starting balance is income (Ready to Assign).
      // Credit accounts: existing debt is neutral (uncategorized); it shows up as an
      // unfunded card balance, not as negative income.
      const rta =
        input.onBudget && !isCreditType(input.type)
          ? await tx.category.findFirst({
              where: { budgetId: input.budgetId, kind: "READY_TO_ASSIGN" },
            })
          : null;
      await tx.transaction.create({
        data: {
          id: await r.newId("transaction"),
          budgetId: input.budgetId,
          accountId: account.id,
          date: toDateOnly(input.date),
          amount: input.balance,
          payeeId: startingPayee?.id,
          categoryId: rta?.id ?? null,
          cleared: "CLEARED",
          createdById: ctx.userId,
        },
      });
    }
    return account;
  });
}

export async function updateAccount(
  ctx: Ctx,
  input: { accountId: string; name?: string; closed?: boolean; note?: string | null },
) {
  const account = await db.budgetAccount.findFirst({
    where: { id: input.accountId, deletedAt: null },
  });
  if (!account) throw new NotFoundError("Account not found");
  await getWritableBudget(ctx, account.budgetId);
  const label =
    input.closed !== undefined && input.closed !== account.closed
      ? `${input.closed ? "Close" : "Reopen"} ${account.name}`
      : `Rename ${account.name}`;
  return record(ctx, account.budgetId, label, async (tx, r) => {
    await r.track("budgetAccount", { id: account.id });
    const linked = await tx.payee.findMany({ where: { transferAccountId: account.id }, select: { id: true } });
    await r.trackMany("payee", linked);
    const linkedCats = await tx.category.findMany({ where: { linkedAccountId: account.id }, select: { id: true } });
    await r.trackMany("category", linkedCats);
    const updated = await tx.budgetAccount.update({
      where: { id: account.id },
      data: { name: input.name, closed: input.closed, note: input.note },
    });
    if (input.name && input.name !== account.name) {
      await tx.payee.updateMany({
        where: { transferAccountId: account.id },
        data: { name: `Transfer : ${input.name}` },
      });
      await tx.category.updateMany({
        where: { linkedAccountId: account.id },
        data: { name: input.name },
      });
    }
    return updated;
  });
}

// ─── Assignments ────────────────────────────────────────────────────────────

export async function setAssigned(ctx: Ctx, categoryId: string, month: Month, amount: number) {
  const category = await db.category.findFirst({
    where: { id: categoryId, deletedAt: null, kind: { not: "READY_TO_ASSIGN" } },
  });
  if (!category) throw new NotFoundError("Category not found");
  await getWritableBudget(ctx, category.budgetId);
  const monthDate = monthToDate(month);
  await record(ctx, category.budgetId, `Assign ${formatCents(amount)} to ${category.name}`, async (tx, r) => {
    await r.track("categoryMonth", { categoryId, month: monthDate });
    await tx.categoryMonth.upsert({
      where: { categoryId_month: { categoryId, month: monthDate } },
      create: { categoryId, month: monthDate, assigned: amount },
      update: { assigned: amount },
    });
  });
}

/**
 * Move money between envelopes in one month: lowers `from`'s assigned amount and raises `to`'s.
 * `from: null` means Ready to Assign (only `to` changes).
 */
export async function moveMoney(
  ctx: Ctx,
  input: { budgetId: string; month: Month; fromCategoryId: string | null; toCategoryId: string; amount: number },
) {
  if (input.amount <= 0) throw new ValidationError("Amount must be positive");
  if (input.fromCategoryId === input.toCategoryId) throw new ValidationError("Pick a different category");
  await getWritableBudget(ctx, input.budgetId);
  const ids = [input.toCategoryId, input.fromCategoryId].filter(Boolean) as string[];
  const found = await db.category.findMany({
    where: { id: { in: ids }, budgetId: input.budgetId, deletedAt: null, kind: { not: "READY_TO_ASSIGN" } },
    select: { id: true, name: true },
  });
  if (found.length !== ids.length) throw new NotFoundError("Category not found");
  const nameOf = (id: string | null) => (id ? found.find((c) => c.id === id)!.name : "Ready to Assign");

  const month = monthToDate(input.month);
  const bump = async (tx: Tx, r: Recorder, categoryId: string, delta: number) => {
    await r.track("categoryMonth", { categoryId, month });
    await tx.categoryMonth.upsert({
      where: { categoryId_month: { categoryId, month } },
      create: { categoryId, month, assigned: delta },
      update: { assigned: { increment: delta } },
    });
  };
  const label = `Move ${formatCents(input.amount)} from ${nameOf(input.fromCategoryId)} to ${nameOf(input.toCategoryId)}`;
  await record(ctx, input.budgetId, label, async (tx, r) => {
    if (input.fromCategoryId) await bump(tx, r, input.fromCategoryId, -input.amount);
    await bump(tx, r, input.toCategoryId, input.amount);
  });
}

/**
 * Add money from Ready to Assign to several categories in one month, as one undo step.
 * Used by Auto-assign. Amounts are additions, not new totals.
 */
export async function assignFromReady(
  ctx: Ctx,
  input: { budgetId: string; month: Month; label: string; items: Array<{ categoryId: string; amount: number }> },
) {
  const items = input.items.filter((i) => i.amount > 0);
  if (items.length === 0) throw new ValidationError("Nothing to assign");
  await getWritableBudget(ctx, input.budgetId);
  const ids = [...new Set(items.map((i) => i.categoryId))];
  const found = await db.category.count({
    where: { id: { in: ids }, budgetId: input.budgetId, deletedAt: null, kind: { not: "READY_TO_ASSIGN" } },
  });
  if (found !== ids.length) throw new NotFoundError("Category not found");

  const month = monthToDate(input.month);
  const total = items.reduce((s, i) => s + i.amount, 0);
  await record(ctx, input.budgetId, `${input.label}: assign ${formatCents(total)}`, async (tx, r) => {
    for (const i of items) {
      await r.track("categoryMonth", { categoryId: i.categoryId, month });
      await tx.categoryMonth.upsert({
        where: { categoryId_month: { categoryId: i.categoryId, month } },
        create: { categoryId: i.categoryId, month, assigned: i.amount },
        update: { assigned: { increment: i.amount } },
      });
    }
  });
}

// ─── Targets ────────────────────────────────────────────────────────────────

type TargetRow = {
  cadence: TargetSpec["cadence"];
  behavior: TargetSpec["behavior"];
  amount: number;
  dayOfWeek: number | null;
  dayOfMonth: number | null;
  dueDate: Date | null;
  every: number | null;
  unit: "MONTH" | "YEAR" | null;
  repeats: boolean;
};

export function toTargetSpec(t: TargetRow): TargetSpec {
  return {
    cadence: t.cadence,
    behavior: t.behavior,
    amount: t.amount,
    dayOfWeek: t.dayOfWeek,
    dayOfMonth: t.dayOfMonth,
    dueDate: t.dueDate ? fromDateOnly(t.dueDate) : null,
    every: t.every,
    unit: t.unit,
    repeats: t.repeats,
  };
}

export async function setTarget(ctx: Ctx, categoryId: string, spec: TargetSpec | null) {
  const category = await db.category.findFirst({
    where: { id: categoryId, deletedAt: null, kind: { not: "READY_TO_ASSIGN" } },
  });
  if (!category) throw new NotFoundError("Category not found");
  await getWritableBudget(ctx, category.budgetId);
  if (!spec) {
    await record(ctx, category.budgetId, `Remove target from ${category.name}`, async (tx, r) => {
      await r.track("target", { categoryId });
      await tx.target.deleteMany({ where: { categoryId } });
    });
    return;
  }
  if (spec.amount <= 0) throw new ValidationError("Target amount must be more than zero");
  if ((spec.cadence === "YEARLY" || spec.cadence === "CUSTOM") && !spec.dueDate) {
    throw new ValidationError("Pick a date");
  }
  const data = {
    cadence: spec.cadence,
    behavior: spec.behavior,
    amount: spec.amount,
    dayOfWeek: spec.cadence === "WEEKLY" ? (spec.dayOfWeek ?? 6) : null,
    dayOfMonth: spec.cadence === "MONTHLY" || spec.cadence === "DEBT" ? (spec.dayOfMonth ?? null) : null,
    dueDate: spec.dueDate && (spec.cadence === "YEARLY" || spec.cadence === "CUSTOM") ? toDateOnly(spec.dueDate) : null,
    every: spec.cadence === "CUSTOM" ? (spec.every ?? 1) : null,
    unit: spec.cadence === "CUSTOM" ? (spec.unit ?? "MONTH") : null,
    repeats: spec.cadence === "CUSTOM" ? spec.repeats !== false : true,
  };
  await record(ctx, category.budgetId, `Set target on ${category.name}`, async (tx, r) => {
    await r.track("target", { categoryId });
    await tx.target.upsert({ where: { categoryId }, create: { categoryId, ...data }, update: data });
  });
}

/** The loan a category is paired with (for the Debt target form), with its current balance. */
export async function getCategoryLoan(ctx: Ctx, categoryId: string) {
  const category = await db.category.findFirst({ where: { id: categoryId, deletedAt: null } });
  if (!category) throw new NotFoundError("Category not found");
  await getReadableBudget(ctx, category.budgetId);
  if (!category.loanAccountId) return null;
  const { getLoan } = await import("./loans");
  const loan = await getLoan(ctx, category.loanAccountId);
  return {
    accountId: loan.account.id,
    name: loan.account.name,
    balance: loan.balance,
    term: loan.term,
  };
}

// ─── Budget month view ──────────────────────────────────────────────────────

async function loadEngineInput(budgetId: string): Promise<EngineInput & { budgetName: string }> {
  const [budget, accounts, categories, transactions, assigned] = await Promise.all([
    db.budget.findUniqueOrThrow({ where: { id: budgetId } }),
    db.budgetAccount.findMany({ where: { budgetId, deletedAt: null } }),
    db.category.findMany({ where: { budgetId, deletedAt: null } }),
    db.transaction.findMany({
      // Unapproved (imported, not yet reviewed) transactions stay out of the budget, like YNAB.
      where: { budgetId, deletedAt: null, approved: true },
      select: {
        accountId: true,
        payee: { select: { name: true, transferAccountId: true } },
        date: true,
        amount: true,
        categoryId: true,
        transferAccountId: true,
        subtransactions: {
          where: { deletedAt: null },
          select: { amount: true, categoryId: true, transferAccountId: true },
        },
      },
    }),
    db.categoryMonth.findMany({
      where: { category: { budgetId } },
      select: { categoryId: true, month: true, assigned: true },
    }),
  ]);

  const lines: EngineInput["lines"] = [];
  for (const t of transactions) {
    const date = fromDateOnly(t.date);
    // Uncategorized starting balances (credit card debt) count toward the card's balance but are
    // budget-neutral.
    if (!t.categoryId && t.payee?.name === "Starting Balance" && !t.payee.transferAccountId) {
      lines.push({ accountId: t.accountId, date, amount: t.amount, categoryId: null, transferAccountId: null, neutral: true });
      continue;
    }
    if (t.subtransactions.length > 0) {
      for (const s of t.subtransactions) {
        lines.push({
          accountId: t.accountId,
          date,
          amount: s.amount,
          categoryId: s.categoryId,
          transferAccountId: s.transferAccountId,
        });
      }
    } else {
      lines.push({
        accountId: t.accountId,
        date,
        amount: t.amount,
        categoryId: t.categoryId,
        transferAccountId: t.transferAccountId,
      });
    }
  }

  return {
    budgetName: budget.name,
    firstMonth: dateToMonth(budget.firstMonth),
    accounts: accounts.map((a) => ({ id: a.id, onBudget: a.onBudget, isCredit: isCreditType(a.type) })),
    categories: categories.map((c) => ({ id: c.id, kind: c.kind, linkedAccountId: c.linkedAccountId })),
    lines,
    assigned: assigned.map((a) => ({
      categoryId: a.categoryId,
      month: dateToMonth(a.month),
      amount: a.assigned,
    })),
  };
}

/**
 * The transactions behind a category's Activity for one month, matching the engine: approved,
 * on-budget accounts, split parts by their own category, transfers between on-budget accounts
 * excluded, and lines dated before the budget's first month counted in that first month.
 */
export async function listCategoryActivity(ctx: Ctx, input: { budgetId: string; categoryId: string; month: Month }) {
  const budget = await getReadableBudget(ctx, input.budgetId);
  const firstMonth = dateToMonth(budget.firstMonth);
  const start = input.month <= firstMonth ? "0001-01-01" : `${input.month}-01`;
  const end = `${addMonths(input.month, 1)}-01`;
  const rows = await db.$queryRaw<
    Array<{ id: string; date: Date; accountId: string; account: string; payee: string | null; memo: string | null; amount: number }>
  >`
    SELECT t.id, t.date, a.id AS "accountId", a.name AS account, p.name AS payee,
           COALESCE(s.memo, t.memo) AS memo, COALESCE(s.amount, t.amount) AS amount
    FROM transactions t
    LEFT JOIN subtransactions s ON s.transaction_id = t.id AND s.deleted_at IS NULL
    JOIN budget_accounts a ON a.id = t.account_id AND a.on_budget
    LEFT JOIN budget_accounts ta ON ta.id = COALESCE(s.transfer_account_id, t.transfer_account_id)
    LEFT JOIN payees p ON p.id = COALESCE(s.payee_id, t.payee_id)
    WHERE t.budget_id = ${input.budgetId}::uuid AND t.deleted_at IS NULL AND t.approved
      AND COALESCE(s.category_id, t.category_id) = ${input.categoryId}::uuid
      AND NOT COALESCE(ta.on_budget, false)
      AND t.date >= ${start}::date AND t.date < ${end}::date
    ORDER BY t.date DESC, COALESCE(s.amount, t.amount)
    LIMIT 500`;
  return rows.map((r) => ({ ...r, date: fromDateOnly(r.date) }));
}

export async function getBudgetMonth(ctx: Ctx, budgetId: string, month: Month) {
  const budget = await getReadableBudget(ctx, budgetId);
  const input = await loadEngineInput(budgetId);
  const firstMonth = input.firstMonth;
  const effectiveMonth = month < firstMonth ? firstMonth : month;
  const result = computeBudget(input, effectiveMonth);
  const monthResult = result.months.get(effectiveMonth)!;
  const thisMonth = currentMonth();
  const historyBefore = effectiveMonth < thisMonth ? effectiveMonth : thisMonth;

  const groups = await db.categoryGroup.findMany({
    where: { budgetId, deletedAt: null, NOT: { name: "Internal", isSystem: true } },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    include: {
      categories: {
        where: { deletedAt: null },
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
        include: { target: true },
      },
    },
  });

  const empty = { carryover: 0, assigned: 0, activity: 0, available: 0, cashOverspent: 0, creditOverspent: 0 };

  // Money already assigned in later months, per month (this is what Ready to Assign subtracts).
  const futureByMonth = new Map<Month, number>();
  for (const a of input.assigned) {
    if (a.month > effectiveMonth) futureByMonth.set(a.month, (futureByMonth.get(a.month) ?? 0) + a.amount);
  }
  const assignedInFuture = [...futureByMonth]
    .filter(([, amount]) => amount !== 0)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([month, amount]) => ({ month, amount }));

  return {
    budget: {
      id: budget.id,
      name: budget.name,
      owner: budget.owner,
      canEdit: budget.ownerId === ctx.userId,
      firstMonth,
    },
    month: effectiveMonth,
    summary: {
      income: monthResult.income,
      assigned: monthResult.assigned,
      activity: monthResult.activity,
      overspentLastMonth: monthResult.overspentLastMonth,
      readyToAssign: monthResult.readyToAssign,
      uncategorized: monthResult.uncategorized,
      assignedInFuture,
    },
    groups: groups
      .filter((g) => g.categories.length > 0 || !g.isSystem)
      .map((g) => {
        const categories = g.categories.map((c) => ({
          id: c.id,
          name: c.name,
          kind: c.kind,
          hidden: c.hidden,
          note: c.note,
          target: c.target ? toTargetSpec(c.target) : null,
          spendingHistory: c.kind === "NORMAL" ? categorySpendingHistory(result, c.id, historyBefore) : null,
          ...(monthResult.categories.get(c.id) ?? empty),
        }));
        return {
          id: g.id,
          name: g.name,
          isSystem: g.isSystem,
          assigned: categories.reduce((s, c) => s + c.assigned, 0),
          activity: categories.reduce((s, c) => s + c.activity, 0),
          available: categories.reduce((s, c) => s + c.available, 0),
          categories,
        };
      }),
  };
}

// ─── Accounts list ──────────────────────────────────────────────────────────

/**
 * `cardPayments` adds each card's payment details (`payment`). It runs the whole budget engine,
 * so only callers that show them ask for it.
 */
export async function listAccounts(ctx: Ctx, budgetId: string, opts: { cardPayments?: boolean } = {}) {
  await getReadableBudget(ctx, budgetId);
  const [accounts, sums] = await Promise.all([
    db.budgetAccount.findMany({
      where: { budgetId, deletedAt: null },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    }),
    db.transaction.groupBy({
      by: ["accountId", "cleared"],
      where: { budgetId, deletedAt: null },
      _sum: { amount: true },
    }),
  ]);
  const pending = await db.transaction.groupBy({
    by: ["accountId"],
    where: { budgetId, deletedAt: null, approved: false },
    _count: { _all: true },
  });
  const links = await db.bankAccountLink.findMany({
    where: { accountId: { in: accounts.map((a) => a.id) } },
    select: { accountId: true, institution: true, name: true, mode: true, balance: true, lastSyncedAt: true },
  });
  const { loanAccruals } = await import("./loans");
  const accruals = await loanAccruals(budgetId);

  // Card payment details for this month: what's set aside to pay each card, and this month's
  // credit overspending on it (purchases not covered by a category).
  const cards = accounts.filter((a) => a.onBudget && isCreditType(a.type));
  const payment = new Map<string, { available: number; overspent: number; categoryId: string | null }>();
  if (opts.cardPayments && cards.length > 0) {
    const input = await loadEngineInput(budgetId);
    const month = currentMonth() < input.firstMonth ? input.firstMonth : currentMonth();
    const m = computeBudget(input, month).months.get(month)!;
    for (const card of cards) {
      const pc = input.categories.find((c) => c.kind === "CREDIT_CARD_PAYMENT" && c.linkedAccountId === card.id);
      payment.set(card.id, {
        available: pc ? (m.categories.get(pc.id)?.available ?? 0) : 0,
        overspent: m.creditOverspentByCard.get(card.id) ?? 0,
        categoryId: pc?.id ?? null,
      });
    }
  }

  return accounts.map((a) => {
    let cleared = 0;
    let uncleared = 0;
    for (const s of sums) {
      if (s.accountId !== a.id) continue;
      if (s.cleared === "UNCLEARED") uncleared += s._sum.amount ?? 0;
      else cleared += s._sum.amount ?? 0;
    }
    // Loans: interest and escrow computed from the loan terms count as cleared.
    for (const x of accruals.get(a.id) ?? []) cleared += x.amount;
    return {
      id: a.id,
      name: a.name,
      type: a.type,
      onBudget: a.onBudget,
      closed: a.closed,
      note: a.note,
      cleared,
      uncleared,
      balance: cleared + uncleared,
      lastReconciledAt: a.lastReconciledAt?.toISOString() ?? null,
      unapproved: pending.find((p) => p.accountId === a.id)?._count._all ?? 0,
      payment: payment.get(a.id) ?? null,
      bankLink: bankLinkOf(links.find((l) => l.accountId === a.id), a.type),
    };
  });
}

/** The SimpleFIN link feeding an account, with the bank balance in Pine's sign (debt negative). */
function bankLinkOf(
  l: { institution: string | null; name: string; mode: string; balance: number | null; lastSyncedAt: Date | null } | undefined,
  type: AccountType,
) {
  if (!l) return null;
  const liability = isCreditType(type) || ["MORTGAGE", "AUTO_LOAN", "STUDENT_LOAN", "PERSONAL_LOAN", "OTHER_LOAN", "OTHER_LIABILITY"].includes(type);
  return {
    institution: l.institution,
    name: l.name,
    mode: l.mode as "transactions" | "balance",
    bankBalance: l.balance === null ? null : liability ? -Math.abs(l.balance) : l.balance,
    lastSyncedAt: l.lastSyncedAt?.toISOString() ?? null,
  };
}

// ─── Transactions ───────────────────────────────────────────────────────────

export const REGISTER_PAGE = 300;

/**
 * Ids (newest first) of the transactions in `where` matching `q`. Each query token must match the
 * payee, imported payee, memo, category, account or a split's memo/category, allowing small typos
 * ("buis" finds "Business"), or equal the amount ("45.12", "$1,200").
 */
async function searchTransactionIds(budgetId: string, where: Prisma.TransactionWhereInput, q: string): Promise<string[]> {
  const tokens = searchTokens(q);
  if (tokens.length === 0) return [];
  const [rows, payees, categories, accounts] = await Promise.all([
    db.transaction.findMany({
      where,
      orderBy: [{ date: "desc" }, { createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        amount: true,
        memo: true,
        importedPayee: true,
        payeeId: true,
        categoryId: true,
        accountId: true,
        subtransactions: { where: { deletedAt: null }, select: { memo: true, categoryId: true } },
      },
    }),
    db.payee.findMany({ where: { budgetId }, select: { id: true, name: true } }),
    db.category.findMany({ where: { budgetId }, select: { id: true, name: true } }),
    db.budgetAccount.findMany({ where: { budgetId }, select: { id: true, name: true } }),
  ]);

  // Per token, the payee/category/account ids whose names match (names repeat across many rows).
  const nameHits = (list: Array<{ id: string; name: string }>, t: string) =>
    new Set(list.filter((x) => tokenMatches(t, x.name)).map((x) => x.id));
  const perToken = tokens.map((t) => {
    const n = Number(t.replace(/[$,]/g, ""));
    return {
      t,
      cents: /\d/.test(t) && Number.isFinite(n) ? Math.round(Math.abs(n) * 100) : null,
      payees: nameHits(payees, t),
      categories: nameHits(categories, t),
      accounts: nameHits(accounts, t),
    };
  });

  return rows
    .filter((r) =>
      perToken.every(
        (p) =>
          (p.cents !== null && Math.abs(r.amount) === p.cents) ||
          (r.payeeId !== null && p.payees.has(r.payeeId)) ||
          (r.categoryId !== null && p.categories.has(r.categoryId)) ||
          p.accounts.has(r.accountId) ||
          tokenMatches(p.t, r.memo) ||
          tokenMatches(p.t, r.importedPayee) ||
          r.subtransactions.some(
            (s) => tokenMatches(p.t, s.memo) || (s.categoryId !== null && p.categories.has(s.categoryId)),
          ),
      ),
    )
    .map((r) => r.id);
}

/**
 * One page of a register (newest first), with each row's running balance computed over the
 * account's full history. `q` is a fuzzy search (see `searchTransactionIds`).
 */
export async function listTransactions(
  ctx: Ctx,
  input: { budgetId: string; accountId?: string; limit?: number; q?: string; unapproved?: boolean; hideReconciled?: boolean },
) {
  await getReadableBudget(ctx, input.budgetId);
  const limit = Math.min(Math.max(input.limit ?? REGISTER_PAGE, 1), 20000);
  const q = input.q?.trim();
  const where: Prisma.TransactionWhereInput = {
    budgetId: input.budgetId,
    deletedAt: null,
    ...(input.accountId ? { accountId: input.accountId } : {}),
    ...(input.unapproved ? { approved: false } : {}),
    ...(input.hideReconciled ? { cleared: { not: "RECONCILED" as const } } : {}),
  };
  let total: number;
  if (q) {
    // Fuzzy search runs in JS over a light projection, then the page is loaded by id.
    const ids = await searchTransactionIds(input.budgetId, where, q);
    total = ids.length;
    where.id = { in: ids.slice(0, limit) };
  } else {
    total = await db.transaction.count({ where });
  }

  const [rows] = await Promise.all([
    db.transaction.findMany({
      where,
      orderBy: [{ date: "desc" }, { createdAt: "desc" }, { id: "desc" }],
      take: limit,
      include: {
        account: { select: { name: true } },
        payee: { select: { name: true } },
        category: { select: { name: true } },
        subtransactions: {
          where: { deletedAt: null },
          orderBy: { sortOrder: "asc" },
          include: { category: { select: { name: true } } },
        },
      },
    }),
  ]);

  // Running balance in the same order the register shows (oldest → newest).
  const running = new Map<string, number>();
  if (input.accountId && rows.length > 0) {
    const ids = rows.map((r) => r.id);
    const result = await db.$queryRaw<Array<{ id: string; running: bigint }>>`
      SELECT id, running FROM (
        SELECT id, SUM(amount) OVER (ORDER BY date, created_at, id) AS running
        FROM transactions
        WHERE account_id = ${input.accountId}::uuid AND deleted_at IS NULL
      ) t
      WHERE id = ANY(${ids}::uuid[])`;
    for (const r of result) running.set(r.id, Number(r.running));
  }

  return {
    total,
    hasMore: total > rows.length,
    rows: rows.map((t) => ({
      id: t.id,
      accountId: t.accountId,
      accountName: t.account.name,
      date: fromDateOnly(t.date),
      amount: t.amount,
      running: running.get(t.id) ?? null,
      payeeId: t.payeeId,
      payeeName: t.payee?.name ?? null,
      categoryId: t.categoryId,
      categoryName: t.category?.name ?? null,
      memo: t.memo,
      cleared: t.cleared,
      approved: t.approved,
      importedPayee: t.importedPayee,
      flagColor: t.flagColor,
      transferAccountId: t.transferAccountId,
      transferTransactionId: t.transferTransactionId,
      subtransactions: t.subtransactions.map((s) => ({
        id: s.id,
        amount: s.amount,
        categoryId: s.categoryId,
        categoryName: s.category?.name ?? null,
        memo: s.memo,
      })),
    })),
  };
}

export type TransactionInput = {
  budgetId: string;
  accountId: string;
  date: string;
  amount: number;
  /** Either an existing payee id, a new payee name, or a transfer target account. */
  payeeId?: string | null;
  payeeName?: string | null;
  transferAccountId?: string | null;
  categoryId?: string | null;
  memo?: string | null;
  cleared?: "UNCLEARED" | "CLEARED";
  flagColor?: FlagColor | null;
  splits?: Array<{ amount: number; categoryId: string | null; memo?: string | null }>;
};

async function resolvePayee(
  tx: Tx,
  r: Recorder,
  budgetId: string,
  input: TransactionInput,
): Promise<string | null> {
  if (input.transferAccountId) {
    const p = await tx.payee.findFirst({ where: { budgetId, transferAccountId: input.transferAccountId } });
    return p?.id ?? null;
  }
  if (input.payeeId) return input.payeeId;
  const name = input.payeeName?.trim();
  if (!name) return null;
  const existing = await tx.payee.findFirst({
    where: { budgetId, deletedAt: null, transferAccountId: null, name: { equals: name, mode: "insensitive" } },
  });
  if (existing) return existing.id;
  return (await tx.payee.create({ data: { id: await r.newId("payee"), budgetId, name } })).id;
}

export async function validateTransaction(budgetId: string, input: TransactionInput) {
  const accountIds = [input.accountId, input.transferAccountId].filter(Boolean) as string[];
  const accounts = await db.budgetAccount.findMany({
    where: { id: { in: accountIds }, budgetId, deletedAt: null },
  });
  if (accounts.length !== new Set(accountIds).size) throw new ValidationError("Unknown account");
  if (input.transferAccountId === input.accountId) {
    throw new ValidationError("Cannot transfer to the same account");
  }
  if (input.splits && input.splits.length > 0) {
    if (!accounts.find((a) => a.id === input.accountId)?.onBudget) {
      throw new ValidationError("Tracking accounts don't use categories, so they can't be split");
    }
    if (input.transferAccountId) throw new ValidationError("Split transfers are not supported yet");
    const sum = input.splits.reduce((s, x) => s + x.amount, 0);
    if (sum !== input.amount) throw new ValidationError("Split amounts must add up to the total");
  }
  const account = accounts.find((a) => a.id === input.accountId)!;
  const other = accounts.find((a) => a.id === input.transferAccountId);
  // Category only applies when money leaves/enters the budget.
  const needsCategory = account.onBudget && (!other || !other.onBudget);
  return { account, other, needsCategory };
}

/** Fields set by intake (file import, bank sync) rather than by the user. */
export type TransactionExtra = {
  approved?: boolean;
  importId?: string | null;
  importedPayee?: string | null;
  importedCategory?: string | null;
};

export async function createTransaction(ctx: Ctx, input: TransactionInput) {
  await getWritableBudget(ctx, input.budgetId);
  const v = await validateTransaction(input.budgetId, input);
  return record(ctx, input.budgetId, `Add transaction ${await describeTxn(input)}`, (tx, r) =>
    createTransactionTx(tx, r, ctx, input, v),
  );
}

export async function createTransactionTx(
  tx: Tx,
  r: Recorder,
  ctx: Ctx,
  input: TransactionInput,
  { account, other, needsCategory }: Awaited<ReturnType<typeof validateTransaction>>,
  keep?: { cleared: ClearedStatus; flagColor: FlagColor | null },
  extra?: TransactionExtra,
) {
  const payeeId = await resolvePayee(tx, r, input.budgetId, input);
  const hasSplits = (input.splits?.length ?? 0) > 0;
  const mainId = await r.newId("transaction");
  const pairId = other ? await r.newId("transaction") : null;
  const splitIds: string[] = [];
  for (const _ of input.splits ?? []) splitIds.push(await r.newId("subtransaction"));

  const main = await tx.transaction.create({
    data: {
      id: mainId,
      budgetId: input.budgetId,
      accountId: account.id,
      date: toDateOnly(input.date),
      amount: input.amount,
      payeeId,
      categoryId: needsCategory && !hasSplits ? (input.categoryId ?? null) : null,
      memo: input.memo ?? null,
      cleared: input.cleared ?? keep?.cleared ?? "UNCLEARED",
      flagColor: input.flagColor === undefined ? (keep?.flagColor ?? null) : input.flagColor,
      transferAccountId: other?.id ?? null,
      createdById: ctx.userId,
      approved: extra?.approved ?? true,
      importId: extra?.importId ?? null,
      importedPayee: extra?.importedPayee ?? null,
      importedCategory: extra?.importedCategory ?? null,
      subtransactions: hasSplits
        ? {
            create: input.splits!.map((s, i) => ({
              id: splitIds[i],
              amount: s.amount,
              categoryId: s.categoryId,
              memo: s.memo ?? null,
              sortOrder: i,
            })),
          }
        : undefined,
    },
  });

  if (other && pairId) {
    const backPayee = await tx.payee.findFirst({
      where: { budgetId: input.budgetId, transferAccountId: account.id },
    });
    const otherNeedsCategory = other.onBudget && !account.onBudget;
    await tx.transaction.create({
      data: {
        id: pairId,
        budgetId: input.budgetId,
        accountId: other.id,
        date: toDateOnly(input.date),
        amount: -input.amount,
        payeeId: backPayee?.id ?? null,
        categoryId: otherNeedsCategory ? (input.categoryId ?? null) : null,
        memo: input.memo ?? null,
        transferAccountId: account.id,
        transferTransactionId: main.id,
        createdById: ctx.userId,
        approved: extra?.approved ?? true,
      },
    });
    await tx.transaction.update({ where: { id: main.id }, data: { transferTransactionId: pairId } });
  }
  return main;
}

async function getWritableTransaction(ctx: Ctx, id: string) {
  const t = await db.transaction.findFirst({ where: { id, deletedAt: null } });
  if (!t) throw new NotFoundError("Transaction not found");
  await getWritableBudget(ctx, t.budgetId);
  return t;
}

/** Soft-delete a transaction and its transfer pair. */
async function deleteTransactionTx(tx: Tx, r: Recorder, t: { id: string; transferTransactionId: string | null }) {
  const ids = [t.id, t.transferTransactionId].filter(Boolean) as string[];
  await r.trackMany("transaction", ids.map((id) => ({ id })));
  await tx.transaction.updateMany({ where: { id: { in: ids } }, data: { deletedAt: new Date() } });
}

/**
 * Simplest correct approach: delete (soft) and recreate the transaction and its pair. One undo step.
 * Imported rows keep their import fields (the import id moves to the new row so re-imports still
 * see it). Saving an unapproved row approves it, and teaches the matcher its payee.
 */
export async function updateTransaction(ctx: Ctx, id: string, input: TransactionInput) {
  const existing = await getWritableTransaction(ctx, id);
  if (existing.budgetId !== input.budgetId) throw new ValidationError("Budget mismatch");
  const v = await validateTransaction(input.budgetId, input);
  return record(ctx, input.budgetId, `Edit transaction ${await describeTxn(input)}`, async (tx, r) => {
    await deleteTransactionTx(tx, r, existing);
    if (existing.importId) await tx.transaction.update({ where: { id: existing.id }, data: { importId: null } });
    const created = await createTransactionTx(
      tx,
      r,
      ctx,
      input,
      v,
      { cleared: existing.cleared, flagColor: existing.flagColor },
      {
        approved: true,
        importId: existing.importId,
        importedPayee: existing.importedPayee,
        importedCategory: existing.importedCategory,
      },
    );
    if (existing.importedPayee && created.payeeId) {
      const { learnPayeeAlias } = await import("./intake");
      await learnPayeeAlias(tx, r, input.budgetId, existing.importedPayee, created.payeeId);
    }
    return created;
  });
}

export async function deleteTransaction(ctx: Ctx, id: string) {
  const t = await getWritableTransaction(ctx, id);
  const payee = t.payeeId ? await db.payee.findUnique({ where: { id: t.payeeId }, select: { name: true } }) : null;
  await record(ctx, t.budgetId, `Delete transaction ${payee?.name ?? ""} ${formatCents(t.amount)}`.replace("  ", " "), (tx, r) =>
    deleteTransactionTx(tx, r, t),
  );
}

async function describeTxn(input: TransactionInput) {
  let who = input.payeeName?.trim() || "";
  if (!who && input.transferAccountId) {
    const a = await db.budgetAccount.findUnique({ where: { id: input.transferAccountId }, select: { name: true } });
    who = a ? `transfer to ${a.name}` : "transfer";
  }
  return `${who ? `${who} ` : ""}${formatCents(input.amount)}`;
}

export type FlagColor = "RED" | "ORANGE" | "YELLOW" | "GREEN" | "BLUE" | "PURPLE";

/**
 * Edit many transactions at once. Category and memo apply to non-transfer, non-split lines only
 * (transfers and splits keep their categories). Paired transfer rows get the same flag/cleared.
 */
export async function bulkUpdateTransactions(
  ctx: Ctx,
  input: {
    budgetId: string;
    ids: string[];
    categoryId?: string | null;
    memo?: string | null;
    flagColor?: FlagColor | null;
    cleared?: "UNCLEARED" | "CLEARED";
    delete?: boolean;
  },
) {
  await getWritableBudget(ctx, input.budgetId);
  const rows = await db.transaction.findMany({
    where: { id: { in: input.ids }, budgetId: input.budgetId, deletedAt: null },
    select: { id: true, transferTransactionId: true, transferAccountId: true, cleared: true, account: { select: { onBudget: true } }, _count: { select: { subtransactions: { where: { deletedAt: null } } } } },
  });
  if (rows.length === 0) return { updated: 0 };
  const ids = rows.map((r) => r.id);

  const n = `${rows.length} transaction${rows.length === 1 ? "" : "s"}`;
  if (input.delete) {
    const all = [...ids, ...(rows.map((r) => r.transferTransactionId).filter(Boolean) as string[])];
    await record(ctx, input.budgetId, `Delete ${n}`, async (tx, r) => {
      await r.trackMany("transaction", all.map((id) => ({ id })));
      await tx.transaction.updateMany({ where: { id: { in: all } }, data: { deletedAt: new Date() } });
    });
    return { updated: rows.length };
  }

  if (input.categoryId) {
    const ok = await db.category.count({
      where: { id: input.categoryId, budgetId: input.budgetId, deletedAt: null, kind: { not: "CREDIT_CARD_PAYMENT" } },
    });
    if (!ok) throw new ValidationError("Unknown category");
  }

  const label =
    input.categoryId !== undefined
      ? `Categorize ${n}`
      : input.memo !== undefined
        ? `Set memo on ${n}`
        : input.flagColor !== undefined
          ? `${input.flagColor ? "Flag" : "Unflag"} ${n}`
          : `Mark ${n} ${input.cleared === "CLEARED" ? "cleared" : "uncleared"}`;
  await record(ctx, input.budgetId, label, async (tx, r) => {
    await r.trackMany("transaction", ids.map((id) => ({ id })));
    if (input.categoryId !== undefined) {
      const categorizable = rows
        .filter((r) => r.account.onBudget && !r.transferAccountId && r._count.subtransactions === 0)
        .map((r) => r.id);
      await tx.transaction.updateMany({ where: { id: { in: categorizable } }, data: { categoryId: input.categoryId } });
    }
    if (input.memo !== undefined) {
      await tx.transaction.updateMany({ where: { id: { in: ids } }, data: { memo: input.memo || null } });
    }
    if (input.flagColor !== undefined) {
      await tx.transaction.updateMany({ where: { id: { in: ids } }, data: { flagColor: input.flagColor } });
    }
    if (input.cleared) {
      await tx.transaction.updateMany({
        where: { id: { in: ids }, cleared: { not: "RECONCILED" } },
        data: { cleared: input.cleared },
      });
    }
  });
  return { updated: rows.length };
}

export async function setCleared(ctx: Ctx, id: string, cleared: "UNCLEARED" | "CLEARED") {
  const t = await getWritableTransaction(ctx, id);
  if (t.cleared === "RECONCILED") throw new ValidationError("Transaction is reconciled");
  await record(ctx, t.budgetId, cleared === "CLEARED" ? "Clear transaction" : "Unclear transaction", async (tx, r) => {
    await r.track("transaction", { id });
    await tx.transaction.update({ where: { id }, data: { cleared } });
  });
}

export async function listPayees(ctx: Ctx, budgetId: string) {
  await getReadableBudget(ctx, budgetId);
  return db.payee.findMany({
    where: { budgetId, deletedAt: null, transferAccountId: null },
    select: { id: true, name: true, defaultCategoryId: true },
    orderBy: { name: "asc" },
  });
}

/** Categories usable on transactions (normal + RTA), grouped. */
export async function listCategoryOptions(ctx: Ctx, budgetId: string) {
  await getReadableBudget(ctx, budgetId);
  const groups = await db.categoryGroup.findMany({
    where: { budgetId, deletedAt: null, NOT: { name: "Credit Card Payments", isSystem: true } },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    include: {
      categories: {
        where: { deletedAt: null, hidden: false },
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
        select: { id: true, name: true, kind: true },
      },
    },
  });
  return groups.map((g) => ({
    id: g.id,
    name: g.name === "Internal" ? "Inflow" : g.name,
    categories: g.categories.map((c) => ({
      id: c.id,
      name: c.kind === "READY_TO_ASSIGN" ? "Ready to Assign" : c.name,
    })),
  }));
}

// ─── Reconciliation ─────────────────────────────────────────────────────────

/**
 * Reconcile an account against the bank's balance (cents, as the bank shows it). If the cleared
 * balance differs, a cleared "Reconciliation Balance Adjustment" is added first (to Ready to Assign
 * on budget accounts, uncategorized on tracking accounts). Then every cleared transaction is
 * locked as RECONCILED. One undo step.
 */
export async function reconcileAccount(ctx: Ctx, input: { accountId: string; balance: number; date: string }) {
  const account = await db.budgetAccount.findFirst({ where: { id: input.accountId, deletedAt: null } });
  if (!account) throw new NotFoundError("Account not found");
  await getWritableBudget(ctx, account.budgetId);
  const { loanAccruals } = await import("./loans");
  const [sum, accruals] = await Promise.all([
    db.transaction.aggregate({
      where: { accountId: account.id, deletedAt: null, cleared: { not: "UNCLEARED" } },
      _sum: { amount: true },
    }),
    loanAccruals(account.budgetId, [account.id]),
  ]);
  const cleared = (sum._sum.amount ?? 0) + (accruals.get(account.id) ?? []).reduce((s, x) => s + x.amount, 0);
  const adjustment = input.balance - cleared;

  const ids = await db.transaction.findMany({
    where: { accountId: account.id, deletedAt: null, cleared: "CLEARED" },
    select: { id: true },
  });
  const label = adjustment
    ? `Reconcile ${account.name} (adjust ${adjustment < 0 ? "-" : ""}${formatCents(adjustment)})`
    : `Reconcile ${account.name}`;
  await record(ctx, account.budgetId, label, async (tx, r) => {
    await r.trackMany("transaction", ids);
    await r.track("budgetAccount", { id: account.id });
    if (adjustment !== 0) {
      let payee = await tx.payee.findFirst({
        where: { budgetId: account.budgetId, name: "Reconciliation Balance Adjustment", transferAccountId: null, deletedAt: null },
      });
      if (!payee) {
        payee = await tx.payee.create({
          data: { id: await r.newId("payee"), budgetId: account.budgetId, name: "Reconciliation Balance Adjustment" },
        });
      }
      const rta = account.onBudget
        ? await tx.category.findFirst({ where: { budgetId: account.budgetId, kind: "READY_TO_ASSIGN" } })
        : null;
      await tx.transaction.create({
        data: {
          id: await r.newId("transaction"),
          budgetId: account.budgetId,
          accountId: account.id,
          date: toDateOnly(input.date),
          amount: adjustment,
          payeeId: payee.id,
          categoryId: rta?.id ?? null,
          cleared: "RECONCILED",
          createdById: ctx.userId,
        },
      });
    }
    await tx.transaction.updateMany({ where: { id: { in: ids.map((i) => i.id) } }, data: { cleared: "RECONCILED" } });
    await tx.budgetAccount.update({ where: { id: account.id }, data: { lastReconciledAt: new Date() } });
  });
  return { adjustment, reconciled: ids.length };
}

/** Undo a reconciled lock on one transaction (back to cleared) so it can be edited. */
export async function unlockTransaction(ctx: Ctx, id: string) {
  const t = await getWritableTransaction(ctx, id);
  if (t.cleared !== "RECONCILED") return;
  await record(ctx, t.budgetId, "Unlock reconciled transaction", async (tx, r) => {
    await r.track("transaction", { id });
    await tx.transaction.update({ where: { id }, data: { cleared: "CLEARED" } });
  });
}
