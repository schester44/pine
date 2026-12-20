// Loan accounts: terms (rate / escrow / minimum payment over time), the paired plan category,
// computed interest + escrow, payoff projections. Interest and escrow are never stored as rows;
// they're recomputed from the account's real activity and its terms on every read.
import { db } from "@pine/db";
import {
  buildAccruals,
  currentMonth,
  dateToMonth,
  evaluateTarget,
  loanHistory,
  monthToDate,
  projectLoan,
  termsFor,
  type Accrual,
  type LoanTerm,
  type Month,
} from "@pine/budget";
import { NotFoundError, ValidationError } from "./errors";
import { record } from "./history";
import { fromDateOnly, getReadableBudget, getWritableBudget, toTargetSpec, type Ctx } from "./budget-service";

export const LOAN_TYPES = ["MORTGAGE", "AUTO_LOAN", "STUDENT_LOAN", "PERSONAL_LOAN", "OTHER_LOAN", "OTHER_LIABILITY"] as const;
export const isLoanType = (t: string) => (LOAN_TYPES as readonly string[]).includes(t);

const fmt = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const money = (c: number) => fmt.format(c / 100);

async function loadTerms(accountIds: string[]): Promise<Map<string, LoanTerm[]>> {
  const rows = await db.loanTerms.findMany({ where: { accountId: { in: accountIds } }, orderBy: { effectiveMonth: "asc" } });
  const out = new Map<string, LoanTerm[]>();
  for (const r of rows) {
    const list = out.get(r.accountId) ?? [];
    list.push({ effectiveMonth: dateToMonth(r.effectiveMonth), interestRate: r.interestRate, escrow: r.escrow, minimumPayment: r.minimumPayment });
    out.set(r.accountId, list);
  }
  return out;
}

/**
 * Computed interest/escrow for each loan account in a budget, through the current month.
 * Used to adjust balances everywhere accounts are shown.
 */
export async function loanAccruals(budgetId: string, accountIds?: string[]): Promise<Map<string, Accrual[]>> {
  const ids =
    accountIds ??
    (await db.budgetAccount.findMany({ where: { budgetId, deletedAt: null, type: { in: [...LOAN_TYPES] } }, select: { id: true } })).map((a) => a.id);
  const terms = await loadTerms(ids);
  const withTerms = ids.filter((id) => terms.get(id)?.length);
  if (withTerms.length === 0) return new Map();
  const rows = await db.transaction.findMany({
    where: { accountId: { in: withTerms }, deletedAt: null },
    select: { accountId: true, date: true, amount: true },
  });
  const through = currentMonth();
  const out = new Map<string, Accrual[]>();
  for (const id of withTerms) {
    const activity = rows.filter((r) => r.accountId === id).map((r) => ({ date: fromDateOnly(r.date), amount: r.amount }));
    out.set(id, buildAccruals(activity, terms.get(id)!, through));
  }
  return out;
}

export async function getLoan(ctx: Ctx, accountId: string) {
  const account = await db.budgetAccount.findFirst({ where: { id: accountId, deletedAt: null } });
  if (!account || !isLoanType(account.type)) throw new NotFoundError("Loan not found");
  const budget = await getReadableBudget(ctx, account.budgetId);

  const [termsMap, rows, category, candidates] = await Promise.all([
    loadTerms([accountId]),
    db.transaction.findMany({
      where: { accountId, deletedAt: null },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      include: { payee: { select: { name: true } }, account: { select: { name: true } } },
    }),
    db.category.findFirst({
      where: { loanAccountId: accountId, deletedAt: null },
      include: { group: { select: { name: true } }, target: true },
    }),
    db.category.findMany({
      where: { budgetId: account.budgetId, deletedAt: null, kind: "NORMAL", hidden: false },
      include: { group: { select: { name: true, hidden: true, sortOrder: true } } },
      orderBy: [{ group: { sortOrder: "asc" } }, { sortOrder: "asc" }],
    }),
  ]);
  const terms = termsMap.get(accountId) ?? [];
  const month = currentMonth();
  const activity = rows.map((r) => ({ date: fromDateOnly(r.date), amount: r.amount }));
  const accruals = buildAccruals(activity, terms, month);
  const history = loanHistory(activity, accruals, month);
  const balance = history.at(-1)?.balance ?? 0;
  const owed = Math.max(0, -balance);
  const term = termsFor(terms, month);
  const original = account.loanOriginalAmount ?? Math.max(0, ...history.map((h) => -h.balance));

  // Projections start next month.
  const next = `${month}` < "9999" ? nextMonth(month) : month;
  const minimum = term ? projectLoan(owed, term, term.minimumPayment, next) : null;
  const targetPayment = category?.target?.cadence === "DEBT" || category?.target?.cadence === "MONTHLY" ? category.target.amount : null;
  const current = term && targetPayment ? projectLoan(owed, term, targetPayment, next) : null;

  let comparison: string | null = null;
  if (minimum && current && Number.isFinite(minimum.months) && Number.isFinite(current.months)) {
    const dm = current.months - minimum.months;
    const di = current.totalInterest - minimum.totalInterest;
    if (dm > 0)
      comparison = `Your monthly target of ${money(targetPayment!)} may increase the time to pay your loan off by ${dm} month${dm === 1 ? "" : "s"} and you may owe an additional ${money(di)} in interest.`;
    else if (dm < 0)
      comparison = `Your monthly target of ${money(targetPayment!)} may pay your loan off ${-dm} month${dm === -1 ? "" : "s"} sooner and save ${money(-di)} in interest.`;
  } else if (term && targetPayment && current && !Number.isFinite(current.months)) {
    comparison = `Your monthly target of ${money(targetPayment)} doesn't cover the monthly interest, so the balance won't go down.`;
  }

  // Paired category: available this month comes from the budget engine via the month view.
  let paired: null | {
    id: string;
    name: string;
    groupName: string;
    target: ReturnType<typeof toTargetSpec> | null;
  } = null;
  if (category) {
    paired = {
      id: category.id,
      name: category.name,
      groupName: category.group.name,
      target: category.target ? toTargetSpec(category.target) : null,
    };
  }

  // Activity grouped by month (newest first), with interest/escrow lines included.
  type Line = { id: string; date: string; kind: "PAYMENT" | "INTEREST" | "ESCROW" | "OTHER"; label: string; detail: string; amount: number };
  const lines: Line[] = [
    ...rows.map((r) => ({
      id: r.id,
      date: fromDateOnly(r.date),
      kind: (r.transferAccountId && r.amount > 0 ? "PAYMENT" : "OTHER") as Line["kind"],
      label: r.transferAccountId && r.amount > 0 ? "Payment" : (r.payee?.name ?? "Adjustment"),
      detail: r.payee?.name?.startsWith("Transfer : ") ? `from ${r.payee.name.slice("Transfer : ".length)}` : (r.memo ?? ""),
      amount: r.amount,
    })),
    ...accruals.map((a, i) => ({
      id: `accrual-${i}`,
      date: a.date,
      kind: a.kind,
      label: a.kind === "INTEREST" ? "Interest" : "Escrow",
      detail: a.kind === "INTEREST" ? "Charged by lender" : "Held for taxes & insurance",
      amount: a.amount,
    })),
  ].sort((a, b) => b.date.localeCompare(a.date) || kindOrder(a.kind) - kindOrder(b.kind));

  const endOf = new Map(history.map((h) => [h.month, h.balance]));
  const months: Array<{ month: Month; balance: number; lines: Line[] }> = [];
  for (const l of lines) {
    const m = l.date.slice(0, 7);
    let g = months.at(-1);
    if (!g || g.month !== m) months.push((g = { month: m, balance: endOf.get(m) ?? 0, lines: [] }));
    g.lines.push(l);
  }

  return {
    account: { id: account.id, name: account.name, type: account.type, closed: account.closed, budgetId: account.budgetId },
    canEdit: budget.ownerId === ctx.userId,
    balance,
    owed,
    original,
    term,
    terms,
    lastPaymentAmount: rows.find((r) => r.transferAccountId && r.amount > 0)?.amount ?? null,
    payoffMonth: minimum?.payoffMonth ?? null,
    history,
    projections: {
      minimum: minimum && Number.isFinite(minimum.months) ? minimum.points : [],
      current: current && Number.isFinite(current.months) ? current.points : [],
    },
    comparison,
    paired,
    categories: candidates
      .filter((c) => !c.group.hidden && (!c.loanAccountId || c.loanAccountId === accountId))
      .map((c) => ({ id: c.id, name: c.name, groupName: c.group.name })),
    months,
  };
}

const kindOrder = (k: string) => (k === "PAYMENT" ? 0 : k === "ESCROW" ? 1 : k === "INTEREST" ? 2 : 3);
const nextMonth = (m: Month) => {
  const [y, mo] = m.split("-").map(Number) as [number, number];
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
};

/** Set the terms effective from a month (replaces any row for that month). */
export async function setLoanTerms(
  ctx: Ctx,
  input: { accountId: string; effectiveMonth: Month; interestRate: number; escrow: number; minimumPayment: number; originalAmount?: number | null },
) {
  const account = await db.budgetAccount.findFirst({ where: { id: input.accountId, deletedAt: null } });
  if (!account || !isLoanType(account.type)) throw new NotFoundError("Loan not found");
  await getWritableBudget(ctx, account.budgetId);
  if (input.interestRate < 0 || input.interestRate > 100000) throw new ValidationError("Interest rate looks wrong");
  const month = monthToDate(input.effectiveMonth);
  await record(ctx, account.budgetId, `Update ${account.name} loan details`, async (tx, r) => {
    const existing = await tx.loanTerms.findUnique({ where: { accountId_effectiveMonth: { accountId: account.id, effectiveMonth: month } } });
    const id = existing?.id ?? (await r.newId("loanTerms"));
    await r.track("loanTerms", { id });
    const data = { interestRate: input.interestRate, escrow: input.escrow, minimumPayment: input.minimumPayment };
    if (existing) await tx.loanTerms.update({ where: { id }, data });
    else await tx.loanTerms.create({ data: { id, accountId: account.id, effectiveMonth: month, ...data } });
    if (input.originalAmount !== undefined) {
      await r.track("budgetAccount", { id: account.id });
      await tx.budgetAccount.update({ where: { id: account.id }, data: { loanOriginalAmount: input.originalAmount } });
    }
  });
}

export async function deleteLoanTerms(ctx: Ctx, accountId: string, effectiveMonth: Month) {
  const account = await db.budgetAccount.findFirst({ where: { id: accountId, deletedAt: null } });
  if (!account) throw new NotFoundError("Loan not found");
  await getWritableBudget(ctx, account.budgetId);
  const row = await db.loanTerms.findUnique({
    where: { accountId_effectiveMonth: { accountId, effectiveMonth: monthToDate(effectiveMonth) } },
  });
  if (!row) return;
  await record(ctx, account.budgetId, `Remove ${account.name} loan change`, async (tx, r) => {
    await r.track("loanTerms", { id: row.id });
    await tx.loanTerms.delete({ where: { id: row.id } });
  });
}

/** Pair (or unpair, with null) a plan category with a loan. One category per loan. */
export async function setLoanCategory(ctx: Ctx, accountId: string, categoryId: string | null) {
  const account = await db.budgetAccount.findFirst({ where: { id: accountId, deletedAt: null } });
  if (!account || !isLoanType(account.type)) throw new NotFoundError("Loan not found");
  await getWritableBudget(ctx, account.budgetId);
  if (categoryId) {
    const c = await db.category.findFirst({ where: { id: categoryId, budgetId: account.budgetId, kind: "NORMAL", deletedAt: null } });
    if (!c) throw new ValidationError("Pick a category from this budget");
  }
  const current = await db.category.findFirst({ where: { loanAccountId: accountId } });
  const target = categoryId ? await db.category.findUnique({ where: { id: categoryId } }) : null;
  await record(ctx, account.budgetId, categoryId ? `Pair ${target?.name} with ${account.name}` : `Unpair ${account.name}`, async (tx, r) => {
    if (current) {
      await r.track("category", { id: current.id });
      await tx.category.update({ where: { id: current.id }, data: { loanAccountId: null } });
    }
    if (categoryId) {
      // A category pays at most one loan.
      await r.track("category", { id: categoryId });
      await tx.category.update({ where: { id: categoryId }, data: { loanAccountId: accountId } });
    }
  });
}

/** Ensure a target-style summary helper is available to the UI without importing budget math. */
export const describePairedTarget = (spec: ReturnType<typeof toTargetSpec> | null, month: Month) =>
  spec ? evaluateTarget(spec, month, { assigned: 0, carryover: 0, available: 0, activity: 0 }, money).summary : null;
