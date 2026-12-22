import { createServerFn } from "@tanstack/react-start";
import z from "zod";
import { ctxOf, mw } from "./action-context";
import * as svc from "@pine/budget-server/budget-service";
import * as intake from "@pine/budget-server/intake";
import * as payees from "./payees";
import * as reports from "./reports";
import * as investments from "./investments";
import * as rules from "@pine/budget-server/rules";

const month = z.string().regex(/^\d{4}-\d{2}$/);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const cents = z.number().int();
const uuid = z.string().uuid();

const accountTypes = [
  "CHECKING",
  "SAVINGS",
  "CASH",
  "CREDIT_CARD",
  "LINE_OF_CREDIT",
  "MORTGAGE",
  "AUTO_LOAN",
  "STUDENT_LOAN",
  "PERSONAL_LOAN",
  "OTHER_LOAN",
  "INVESTMENT",
  "OTHER_ASSET",
  "OTHER_LIABILITY",
] as const;

const flagColor = z.enum(["RED", "ORANGE", "YELLOW", "GREEN", "BLUE", "PURPLE"]);

// ─── Budgets ────────────────────────────────────────────────────────────────

export const listBudgetsAction = createServerFn({ method: "GET" })
  .middleware([...mw])
  .handler(async ({ context }) => {
    const ctx = ctxOf(context);
    const budgets = await svc.listBudgets(ctx);
    return budgets.map((b) => ({
      id: b.id,
      name: b.name,
      owner: b.owner,
      isMine: b.ownerId === ctx.userId,
      createdAt: b.createdAt,
    }));
  });

export const deleteBudgetAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(z.object({ budgetId: uuid }))
  .handler(async ({ data, context }) => {
    await svc.deleteBudget(ctxOf(context), data.budgetId);
  });

export const createBudgetAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(z.object({ name: z.string().min(1), firstMonth: month }))
  .handler(async ({ data, context }) => {
    const b = await svc.createBudget(ctxOf(context), data.name, data.firstMonth);
    return { id: b.id };
  });

export const getBudgetMonthAction = createServerFn({ method: "GET" })
  .middleware([...mw])
  .validator(z.object({ budgetId: uuid, month }))
  .handler(({ data, context }) => svc.getBudgetMonth(ctxOf(context), data.budgetId, data.month));

export const getMonthSpendingAction = createServerFn({ method: "GET" })
  .middleware([...mw])
  .validator(z.object({ budgetId: uuid, month }))
  .handler(({ data, context }) => reports.getMonthSpending(ctxOf(context), data.budgetId, data.month));

export const listCategoryActivityAction = createServerFn({ method: "GET" })
  .middleware([...mw])
  .validator(z.object({ budgetId: uuid, categoryId: uuid, month }))
  .handler(({ data, context }) => svc.listCategoryActivity(ctxOf(context), data));

export const setAssignedAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(z.object({ categoryId: uuid, month, amount: cents }))
  .handler(async ({ data, context }) => {
    await svc.setAssigned(ctxOf(context), data.categoryId, data.month, data.amount);
  });

export const moveMoneyAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(
    z.object({
      budgetId: uuid,
      month,
      fromCategoryId: uuid.nullable(),
      toCategoryId: uuid,
      amount: cents.positive(),
    }),
  )
  .handler(async ({ data, context }) => {
    await svc.moveMoney(ctxOf(context), data);
  });

export const assignFromReadyAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(
    z.object({
      budgetId: uuid,
      month,
      label: z.string().min(1).max(60),
      items: z.array(z.object({ categoryId: uuid, amount: cents.positive() })).min(1).max(500),
    }),
  )
  .handler(async ({ data, context }) => {
    await svc.assignFromReady(ctxOf(context), data);
  });

// ─── Accounts ───────────────────────────────────────────────────────────────

export const listAccountsAction = createServerFn({ method: "GET" })
  .middleware([...mw])
  .validator(z.object({ budgetId: uuid }))
  .handler(({ data, context }) => svc.listAccounts(ctxOf(context), data.budgetId, { cardPayments: true }));

export const createAccountAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(
    z.object({
      budgetId: uuid,
      name: z.string().min(1),
      type: z.enum(accountTypes),
      onBudget: z.boolean(),
      balance: cents,
      date,
    }),
  )
  .handler(async ({ data, context }) => {
    const a = await svc.createAccount(ctxOf(context), data);
    return { id: a.id };
  });

export const updateAccountAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(
    z.object({
      accountId: uuid,
      name: z.string().min(1).optional(),
      closed: z.boolean().optional(),
      note: z.string().nullable().optional(),
    }),
  )
  .handler(async ({ data, context }) => {
    await svc.updateAccount(ctxOf(context), data);
  });

// ─── Transactions ───────────────────────────────────────────────────────────

const transactionInput = z.object({
  budgetId: uuid,
  accountId: uuid,
  date,
  amount: cents,
  payeeId: uuid.nullable().optional(),
  payeeName: z.string().nullable().optional(),
  transferAccountId: uuid.nullable().optional(),
  categoryId: uuid.nullable().optional(),
  memo: z.string().nullable().optional(),
  cleared: z.enum(["UNCLEARED", "CLEARED"]).optional(),
  flagColor: flagColor.nullable().optional(),
  splits: z
    .array(z.object({ amount: cents, categoryId: uuid.nullable(), memo: z.string().nullable().optional() }))
    .optional(),
});

export const listTransactionsAction = createServerFn({ method: "GET" })
  .middleware([...mw])
  .validator(
    z.object({
      budgetId: uuid,
      accountId: uuid.optional(),
      limit: z.number().int().min(1).max(20000).optional(),
      q: z.string().max(200).optional(),
      unapproved: z.boolean().optional(),
      hideReconciled: z.boolean().optional(),
    }),
  )
  .handler(({ data, context }) => svc.listTransactions(ctxOf(context), data));

export const getRegisterOptionsAction = createServerFn({ method: "GET" })
  .middleware([...mw])
  .validator(z.object({ budgetId: uuid }))
  .handler(async ({ data, context }) => {
    const ctx = ctxOf(context);
    const [payees, categoryGroups] = await Promise.all([
      svc.listPayees(ctx, data.budgetId),
      svc.listCategoryOptions(ctx, data.budgetId),
    ]);
    return { payees, categoryGroups };
  });

export const createTransactionAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(transactionInput)
  .handler(async ({ data, context }) => {
    const t = await svc.createTransaction(ctxOf(context), data);
    return { id: t.id };
  });

export const updateTransactionAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(transactionInput.extend({ id: uuid }))
  .handler(async ({ data, context }) => {
    const { id, ...input } = data;
    const t = await svc.updateTransaction(ctxOf(context), id, input);
    return { id: t.id };
  });

export const deleteTransactionAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(z.object({ id: uuid }))
  .handler(async ({ data, context }) => {
    await svc.deleteTransaction(ctxOf(context), data.id);
  });

const targetSpec = z.object({
  cadence: z.enum(["WEEKLY", "MONTHLY", "YEARLY", "CUSTOM", "DEBT"]),
  behavior: z.enum(["SET_ASIDE", "REFILL"]),
  amount: cents.positive(),
  dayOfWeek: z.number().int().min(0).max(6).nullable().optional(),
  dayOfMonth: z.number().int().min(1).max(31).nullable().optional(),
  dueDate: date.nullable().optional(),
  every: z.number().int().min(1).max(120).nullable().optional(),
  unit: z.enum(["MONTH", "YEAR"]).nullable().optional(),
  repeats: z.boolean().optional(),
});

export const setTargetAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(z.object({ categoryId: uuid, target: targetSpec.nullable() }))
  .handler(async ({ data, context }) => {
    await svc.setTarget(ctxOf(context), data.categoryId, data.target);
  });

export const getCategoryLoanAction = createServerFn({ method: "GET" })
  .middleware([...mw])
  .validator(z.object({ categoryId: uuid }))
  .handler(({ data, context }) => svc.getCategoryLoan(ctxOf(context), data.categoryId));


export const bulkUpdateTransactionsAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(
    z.object({
      budgetId: uuid,
      ids: z.array(uuid).min(1).max(1000),
      categoryId: uuid.nullable().optional(),
      memo: z.string().nullable().optional(),
      flagColor: flagColor.nullable().optional(),
      cleared: z.enum(["UNCLEARED", "CLEARED"]).optional(),
      delete: z.boolean().optional(),
    }),
  )
  .handler(({ data, context }) => svc.bulkUpdateTransactions(ctxOf(context), data));

export const setClearedAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(z.object({ id: uuid, cleared: z.enum(["UNCLEARED", "CLEARED"]) }))
  .handler(async ({ data, context }) => {
    await svc.setCleared(ctxOf(context), data.id, data.cleared);
  });

// ─── Undo / redo ────────────────────────────────────────────────────────────

export const undoAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(z.object({ budgetId: uuid }))
  .handler(({ data, context }) => svc.undoLast(ctxOf(context), data.budgetId));

export const redoAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(z.object({ budgetId: uuid }))
  .handler(({ data, context }) => svc.redoLast(ctxOf(context), data.budgetId));

export const getHistoryAction = createServerFn({ method: "GET" })
  .middleware([...mw])
  .validator(z.object({ budgetId: uuid }))
  .handler(({ data, context }) => svc.getHistory(ctxOf(context), data.budgetId));

// ─── Loans ──────────────────────────────────────────────────────────────────

export const getLoanAction = createServerFn({ method: "GET" })
  .middleware([...mw])
  .validator(z.object({ accountId: uuid }))
  .handler(async ({ data, context }) => {
    const { getLoan } = await import("@pine/budget-server/loans");
    return getLoan(ctxOf(context), data.accountId);
  });

export const setLoanTermsAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(
    z.object({
      accountId: uuid,
      effectiveMonth: month,
      interestRate: z.number().int().min(0).max(100000),
      escrow: cents.min(0),
      minimumPayment: cents.min(0),
      originalAmount: cents.min(0).nullable().optional(),
    }),
  )
  .handler(async ({ data, context }) => {
    const { setLoanTerms } = await import("@pine/budget-server/loans");
    await setLoanTerms(ctxOf(context), data);
  });

export const deleteLoanTermsAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(z.object({ accountId: uuid, effectiveMonth: month }))
  .handler(async ({ data, context }) => {
    const { deleteLoanTerms } = await import("@pine/budget-server/loans");
    await deleteLoanTerms(ctxOf(context), data.accountId, data.effectiveMonth);
  });

export const setLoanCategoryAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(z.object({ accountId: uuid, categoryId: uuid.nullable() }))
  .handler(async ({ data, context }) => {
    const { setLoanCategory } = await import("@pine/budget-server/loans");
    await setLoanCategory(ctxOf(context), data.accountId, data.categoryId);
  });

// ─── Intake (import, approval, learned matching) ────────────────────────────

const intakeRow = z.object({
  date,
  amount: cents,
  description: z.string().max(500),
  payeeHint: z.string().max(255).nullable().optional(),
  importedCategory: z.string().max(255).nullable().optional(),
  memo: z.string().max(500).nullable().optional(),
  cleared: z.boolean().optional(),
  sourceId: z.string().max(200).nullable().optional(),
});
const intakeInput = z.object({ accountId: uuid, rows: z.array(intakeRow).max(5000), source: z.string().min(1).max(40) });

export const previewImportAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(intakeInput)
  .handler(({ data, context }) => intake.previewIntake(ctxOf(context), data));

export const importTransactionsAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(intakeInput.extend({ mapping: z.record(z.string(), z.unknown()).optional() }))
  .handler(async ({ data, context }) => {
    const ctx = ctxOf(context);
    const { mapping, ...rest } = data;
    const result = await intake.ingestTransactions(ctx, rest);
    if (mapping) await intake.saveImportMapping(ctx, data.accountId, mapping as never);
    return result;
  });

export const getImportSettingsAction = createServerFn({ method: "GET" })
  .middleware([...mw])
  .validator(z.object({ accountId: uuid }))
  .handler(({ data, context }) => intake.getImportSettings(ctxOf(context), data.accountId));

export const approveTransactionsAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(z.object({ budgetId: uuid, ids: z.array(uuid).min(1).max(5000).optional(), accountId: uuid.optional() }))
  .handler(({ data, context }) => intake.approveTransactions(ctxOf(context), data));

export const suggestCategoryAction = createServerFn({ method: "GET" })
  .middleware([...mw])
  .validator(z.object({ budgetId: uuid, accountId: uuid.nullable().optional(), payeeName: z.string().min(1).max(255), amount: cents.nullable(), date }))
  .handler(({ data, context }) => intake.suggestCategoryFor(ctxOf(context), data));

// ─── Reconciliation ─────────────────────────────────────────────────────────

export const reconcileAccountAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(z.object({ accountId: uuid, balance: cents, date }))
  .handler(({ data, context }) => svc.reconcileAccount(ctxOf(context), data));

export const unlockTransactionAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(z.object({ id: uuid }))
  .handler(({ data, context }) => svc.unlockTransaction(ctxOf(context), data.id));

// ─── Rules ──────────────────────────────────────────────────────────────────

const ruleCondition = z.discriminatedUnion("field", [
  z.object({ field: z.literal("payee"), op: z.enum(["is", "isNot", "contains"]), value: z.string().min(1).max(255) }),
  z.object({ field: z.literal("description"), op: z.enum(["contains", "startsWith", "is"]), value: z.string().min(1).max(255) }),
  z.object({
    field: z.literal("amount"),
    op: z.enum(["eq", "approx", "gt", "gte", "lt", "lte", "between"]),
    value: cents.nonnegative(),
    value2: cents.nonnegative().optional(),
  }),
  z.object({ field: z.literal("direction"), op: z.literal("is"), value: z.enum(["outflow", "inflow"]) }),
  z.object({ field: z.literal("account"), op: z.enum(["is", "isNot"]), value: uuid }),
  z.object({ field: z.literal("importedCategory"), op: z.literal("is"), value: z.string().min(1).max(255) }),
]);
const ruleInput = z.object({
  match: z.enum(["all", "any"]),
  enabled: z.boolean().optional(),
  conditions: z.array(ruleCondition).min(1).max(20),
  actions: z.object({
    categoryId: uuid.nullable().optional(),
    payeeId: uuid.nullable().optional(),
    payeeName: z.string().max(255).nullable().optional(),
    memo: z.string().max(500).nullable().optional(),
    flagColor: flagColor.nullable().optional(),
  }),
});
// zod can't express "value2 required for between" in the union above cleanly; check it here.
const toRuleInput = (r: z.infer<typeof ruleInput>): rules.RuleInput => {
  for (const c of r.conditions) {
    if (c.field === "amount" && c.op === "between" && c.value2 === undefined) throw new Error("Between needs two amounts");
  }
  return r as rules.RuleInput;
};

export const listRulesAction = createServerFn({ method: "GET" })
  .middleware([...mw])
  .validator(z.object({ budgetId: uuid }))
  .handler(({ data, context }) => rules.listRules(ctxOf(context), data.budgetId));

export const createRuleAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(z.object({ budgetId: uuid, rule: ruleInput }))
  .handler(({ data, context }) => rules.createRule(ctxOf(context), data.budgetId, toRuleInput(data.rule)));

export const updateRuleAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(z.object({ id: uuid, rule: ruleInput }))
  .handler(({ data, context }) => rules.updateRule(ctxOf(context), data.id, toRuleInput(data.rule)));

export const setRuleEnabledAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(z.object({ id: uuid, enabled: z.boolean() }))
  .handler(({ data, context }) => rules.setRuleEnabled(ctxOf(context), data.id, data.enabled));

export const deleteRuleAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(z.object({ id: uuid }))
  .handler(({ data, context }) => rules.deleteRule(ctxOf(context), data.id));

export const reorderRulesAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(z.object({ budgetId: uuid, ids: z.array(uuid).max(1000) }))
  .handler(({ data, context }) => rules.reorderRules(ctxOf(context), data.budgetId, data.ids));

export const previewRuleAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(z.object({ budgetId: uuid, rule: ruleInput, since: date.optional() }))
  .handler(({ data, context }) => rules.previewRule(ctxOf(context), data.budgetId, toRuleInput(data.rule), data.since));

export const applyRuleAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(z.object({ id: uuid, since: date.optional() }))
  .handler(({ data, context }) => rules.applyRuleToExisting(ctxOf(context), data.id, data.since));

// ─── Payees ─────────────────────────────────────────────────────────────────

const renameOp = z.enum(["contains", "startsWith", "endsWith", "is"]);

export const listPayeesAction = createServerFn({ method: "GET" })
  .middleware([...mw])
  .validator(z.object({ budgetId: uuid }))
  .handler(({ data, context }) => payees.listPayeesDetailed(ctxOf(context), data.budgetId));

export const getPayeeAction = createServerFn({ method: "GET" })
  .middleware([...mw])
  .validator(z.object({ id: uuid, today: date }))
  .handler(({ data, context }) => payees.getPayee(ctxOf(context), data.id, data.today));

export const updatePayeeAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(
    z.object({
      id: uuid,
      name: z.string().max(255).optional(),
      categoryMode: z.enum(["HISTORY", "FIXED", "NONE"]).optional(),
      defaultCategoryId: uuid.nullable().optional(),
    }),
  )
  .handler(({ data, context }) => payees.updatePayee(ctxOf(context), data.id, data));

export const previewRenameRuleAction = createServerFn({ method: "GET" })
  .middleware([...mw])
  .validator(z.object({ payeeId: uuid, op: renameOp, value: z.string().max(255) }))
  .handler(({ data, context }) => payees.previewRenameRule(ctxOf(context), data.payeeId, data));

export const addRenameRuleAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(z.object({ payeeId: uuid, op: renameOp, value: z.string().min(1).max(255), applyExisting: z.boolean().optional() }))
  .handler(({ data, context }) => payees.addRenameRule(ctxOf(context), data.payeeId, data));

export const deleteRenameRuleAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(z.object({ id: uuid }))
  .handler(({ data, context }) => payees.deleteRenameRule(ctxOf(context), data.id));

export const deletePayeeAliasAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(z.object({ id: uuid }))
  .handler(({ data, context }) => payees.deleteAlias(ctxOf(context), data.id));

export const combinePayeesAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(
    z.object({
      budgetId: uuid,
      ids: z.array(uuid).min(1).max(2000),
      targetId: uuid,
      name: z.string().max(255).optional(),
      renameRule: z.object({ op: renameOp, value: z.string().max(255) }).optional(),
    }),
  )
  .handler(({ data, context }) => payees.combinePayees(ctxOf(context), data.budgetId, data));

export const deletePayeesAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(z.object({ budgetId: uuid, ids: z.array(uuid).min(1).max(2000) }))
  .handler(({ data, context }) => payees.deletePayees(ctxOf(context), data.budgetId, data.ids));

// ─── Reports ────────────────────────────────────────────────────────────────

export const getAgeOfMoneyAction = createServerFn({ method: "GET" })
  .middleware([...mw])
  .validator(z.object({ budgetId: uuid, today: date, months: z.number().int().min(1).max(120).optional() }))
  .handler(({ data, context }) => reports.getAgeOfMoney(ctxOf(context), data.budgetId, data.today, data.months));

export const getSavingsRateAction = createServerFn({ method: "GET" })
  .middleware([...mw])
  .validator(z.object({ budgetId: uuid, today: date }))
  .handler(({ data, context }) => reports.getSavingsRate(ctxOf(context), data.budgetId, data.today));

export const getNetWorthAction = createServerFn({ method: "GET" })
  .middleware([...mw])
  .validator(z.object({ budgetId: uuid }))
  .handler(({ data, context }) => reports.getNetWorth(ctxOf(context), data.budgetId));

export const getSpendingAction = createServerFn({ method: "GET" })
  .middleware([...mw])
  .validator(z.object({ budgetId: uuid }))
  .handler(({ data, context }) => reports.getSpending(ctxOf(context), data.budgetId));

export const listSpendingTransactionsAction = createServerFn({ method: "GET" })
  .middleware([...mw])
  .validator(
    z.object({
      budgetId: uuid,
      categoryIds: z.array(uuid).max(1000),
      from: month,
      to: month,
      excludedAccountIds: z.array(uuid).max(1000),
    }),
  )
  .handler(({ data, context }) => reports.listSpendingTransactions(ctxOf(context), data));

// ─── Investments / Overview ─────────────────────────────────────────────────

export const getInvestmentsAction = createServerFn({ method: "GET" })
  .middleware([...mw])
  .validator(z.object({ budgetId: uuid }))
  .handler(({ data, context }) => investments.getInvestments(ctxOf(context), data.budgetId));

export const getRetirementAccountsAction = createServerFn({ method: "GET" })
  .middleware([...mw])
  .validator(z.object({ budgetId: uuid }))
  .handler(({ data, context }) => investments.getRetirementAccounts(ctxOf(context), data.budgetId));

export const getAccountHoldingsAction = createServerFn({ method: "GET" })
  .middleware([...mw])
  .validator(z.object({ accountId: uuid }))
  .handler(({ data, context }) => investments.getAccountHoldings(ctxOf(context), data.accountId));

export const getOverviewAction = createServerFn({ method: "GET" })
  .middleware([...mw])
  .validator(z.object({ budgetId: uuid }))
  .handler(({ data, context }) => investments.getOverview(ctxOf(context), data.budgetId));
