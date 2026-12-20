// Rules: CRUD, ordering, and running them over transactions. Matching logic is in
// @pine/budget rules.ts; intake.ts runs rules on every incoming row before learned matching.
import { db, type Prisma } from "@pine/db";
import { applyRules, ruleMatches, type RuleActions, type RuleCondition, type RuleSpec, type RuleSubject } from "@pine/budget";
import { NotFoundError, ValidationError } from "./errors";
import { writeUntracked } from "./history";
import { fromDateOnly, getReadableBudget, getWritableBudget, type Ctx } from "./budget-service";

export type RuleInput = {
  match: "all" | "any";
  enabled?: boolean;
  conditions: RuleCondition[];
  actions: RuleActions;
};

const toSpec = (r: { id: string; enabled: boolean; match: string; conditions: unknown; actions: unknown }): RuleSpec => ({
  id: r.id,
  enabled: r.enabled,
  match: r.match === "any" ? "any" : "all",
  conditions: r.conditions as RuleCondition[],
  actions: r.actions as RuleActions,
});

/** Enabled and disabled rules in order (the order they run in). */
export async function loadRules(budgetId: string): Promise<RuleSpec[]> {
  const rows = await db.rule.findMany({ where: { budgetId }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] });
  return rows.map(toSpec);
}

export async function listRules(ctx: Ctx, budgetId: string) {
  await getReadableBudget(ctx, budgetId);
  const list = await loadRules(budgetId);
  // Names for display (ids inside rules are not foreign keys).
  const payeeIds = new Set<string>();
  const accountIds = new Set<string>();
  const categoryIds = new Set<string>();
  for (const r of list) {
    for (const c of r.conditions) {
      if (c.field === "payee" && c.op !== "contains") payeeIds.add(c.value);
      if (c.field === "account") accountIds.add(c.value);
    }
    if (r.actions.payeeId) payeeIds.add(r.actions.payeeId);
    if (r.actions.categoryId) categoryIds.add(r.actions.categoryId);
  }
  const [payees, accounts, categories] = await Promise.all([
    db.payee.findMany({ where: { id: { in: [...payeeIds] } }, select: { id: true, name: true, deletedAt: true } }),
    db.budgetAccount.findMany({ where: { id: { in: [...accountIds] } }, select: { id: true, name: true } }),
    db.category.findMany({ where: { id: { in: [...categoryIds] } }, select: { id: true, name: true, deletedAt: true, hidden: true } }),
  ]);
  return {
    rules: list,
    names: {
      payees: Object.fromEntries(payees.map((p) => [p.id, p.name])),
      accounts: Object.fromEntries(accounts.map((a) => [a.id, a.name])),
      categories: Object.fromEntries(categories.map((c) => [c.id, { name: c.name, unusable: !!c.deletedAt || c.hidden }])),
    },
  };
}

async function validate(budgetId: string, input: RuleInput) {
  if (input.conditions.length === 0) throw new ValidationError("Add at least one condition");
  const a = input.actions;
  if (!a.categoryId && !a.payeeId && !a.payeeName?.trim() && !a.memo?.trim() && !a.flagColor) {
    throw new ValidationError("Add at least one action");
  }
  const payeeIds = [
    ...input.conditions.filter((c) => c.field === "payee" && c.op !== "contains").map((c) => c.value as string),
    ...(a.payeeId ? [a.payeeId] : []),
  ];
  const accountIds = input.conditions.filter((c) => c.field === "account").map((c) => c.value as string);
  const [payees, accounts, category] = await Promise.all([
    db.payee.count({ where: { id: { in: payeeIds }, budgetId } }),
    db.budgetAccount.count({ where: { id: { in: accountIds }, budgetId } }),
    a.categoryId ? db.category.count({ where: { id: a.categoryId, budgetId, deletedAt: null, kind: { not: "CREDIT_CARD_PAYMENT" } } }) : 1,
  ]);
  if (payees !== new Set(payeeIds).size) throw new ValidationError("Unknown payee");
  if (accounts !== new Set(accountIds).size) throw new ValidationError("Unknown account");
  if (!category) throw new ValidationError("Unknown category");
  for (const c of input.conditions) {
    if (c.field === "amount" && (c.value < 0 || (c.op === "between" && c.value2 < 0))) throw new ValidationError("Amounts in conditions are positive");
  }
}

const jsonOf = (v: unknown) => v as Prisma.InputJsonValue;

export async function createRule(ctx: Ctx, budgetId: string, input: RuleInput, position: "top" | "bottom" = "top") {
  await getWritableBudget(ctx, budgetId);
  await validate(budgetId, input);
  return writeUntracked(budgetId, async (tx, r) => {
    const edge = await tx.rule.aggregate({ where: { budgetId }, _min: { sortOrder: true }, _max: { sortOrder: true } });
    const sortOrder = position === "top" ? (edge._min.sortOrder ?? 0) - 1 : (edge._max.sortOrder ?? 0) + 1;
    const rule = await tx.rule.create({
      data: {
        id: await r.newId("rule"),
        budgetId,
        sortOrder,
        enabled: input.enabled ?? true,
        match: input.match,
        conditions: jsonOf(input.conditions),
        actions: jsonOf(input.actions),
      },
    });
    return toSpec(rule);
  });
}

async function getWritableRule(ctx: Ctx, id: string) {
  const rule = await db.rule.findUnique({ where: { id } });
  if (!rule) throw new NotFoundError("Rule not found");
  await getWritableBudget(ctx, rule.budgetId);
  return rule;
}

export async function updateRule(ctx: Ctx, id: string, input: RuleInput) {
  const rule = await getWritableRule(ctx, id);
  await validate(rule.budgetId, input);
  await writeUntracked(rule.budgetId, async (tx, r) => {
    await r.track("rule", { id });
    await tx.rule.update({
      where: { id },
      data: { match: input.match, enabled: input.enabled ?? rule.enabled, conditions: jsonOf(input.conditions), actions: jsonOf(input.actions) },
    });
  });
}

export async function setRuleEnabled(ctx: Ctx, id: string, enabled: boolean) {
  const rule = await getWritableRule(ctx, id);
  await writeUntracked(rule.budgetId, async (tx, r) => {
    await r.track("rule", { id });
    await tx.rule.update({ where: { id }, data: { enabled } });
  });
}

export async function deleteRule(ctx: Ctx, id: string) {
  const rule = await getWritableRule(ctx, id);
  await writeUntracked(rule.budgetId, async (tx, r) => {
    await r.track("rule", { id });
    await tx.rule.delete({ where: { id } });
  });
}

export async function reorderRules(ctx: Ctx, budgetId: string, ids: string[]) {
  await getWritableBudget(ctx, budgetId);
  const existing = await db.rule.findMany({ where: { budgetId }, select: { id: true } });
  if (existing.length !== ids.length || !existing.every((e) => ids.includes(e.id))) throw new ValidationError("Rule list changed; reload");
  await writeUntracked(budgetId, async (tx, r) => {
    await r.trackMany("rule", ids.map((id) => ({ id })));
    for (const [i, id] of ids.entries()) await tx.rule.update({ where: { id }, data: { sortOrder: i } });
  });
}

// ─── Running rules over existing transactions ──────────────────────────────

/**
 * A rule's actions as they apply today: the category is dropped when it can no longer be used
 * (deleted, hidden, in a hidden group, or a card payment category), the same test intake uses.
 */
async function usableActions(budgetId: string, a: RuleActions): Promise<RuleActions> {
  if (!a.categoryId) return a;
  const ok = await db.category.count({
    where: { id: a.categoryId, budgetId, deletedAt: null, hidden: false, kind: { not: "CREDIT_CARD_PAYMENT" }, group: { hidden: false, deletedAt: null } },
  });
  return ok ? a : { ...a, categoryId: undefined };
}

/** Plain transactions a rule can change (no transfers, no splits). */
async function candidateTransactions(budgetId: string, since?: Date) {
  return db.transaction.findMany({
    where: {
      budgetId,
      deletedAt: null,
      transferAccountId: null,
      subtransactions: { none: { deletedAt: null } },
      ...(since ? { date: { gte: since } } : {}),
    },
    select: {
      id: true,
      accountId: true,
      date: true,
      amount: true,
      payeeId: true,
      categoryId: true,
      memo: true,
      flagColor: true,
      cleared: true,
      importedPayee: true,
      importedCategory: true,
      payee: { select: { name: true } },
      account: { select: { onBudget: true, name: true } },
    },
    orderBy: { date: "desc" },
  });
}

const subjectOf = (t: Awaited<ReturnType<typeof candidateTransactions>>[number]): RuleSubject => ({
  accountId: t.accountId,
  amount: t.amount,
  description: t.importedPayee,
  payeeId: t.payeeId,
  payeeName: t.payee?.name ?? null,
  importedCategory: t.importedCategory,
});

/**
 * Existing transactions a rule (saved or being edited) matches, and what it would change.
 * `since` limits the search (default: the last 12 months).
 */
export async function previewRule(ctx: Ctx, budgetId: string, input: RuleInput, since?: string) {
  await getReadableBudget(ctx, budgetId);
  const from = since ? new Date(`${since}T00:00:00Z`) : new Date(Date.now() - 365 * 86_400_000);
  const rows = await candidateTransactions(budgetId, from);
  const spec: RuleSpec = { id: "preview", enabled: true, match: input.match, conditions: input.conditions, actions: input.actions };
  const hits = rows.filter((t) => ruleMatches(spec, subjectOf(t)));
  const actions = await usableActions(budgetId, input.actions);
  // Reconciled rows are never changed by a rule.
  const changes = hits.filter((t) => t.cleared !== "RECONCILED" && wouldChange(t, actions));
  const categoryIds = [...new Set(hits.map((t) => t.categoryId).filter(Boolean) as string[])];
  const cats = await db.category.findMany({ where: { id: { in: categoryIds } }, select: { id: true, name: true } });
  const catName = new Map(cats.map((c) => [c.id, c.name]));
  return {
    matched: hits.length,
    changes: changes.length,
    sample: hits.slice(0, 50).map((t) => ({
      id: t.id,
      date: fromDateOnly(t.date),
      accountName: t.account.name,
      payeeName: t.payee?.name ?? null,
      description: t.importedPayee,
      amount: t.amount,
      categoryName: t.categoryId ? (catName.get(t.categoryId) ?? null) : null,
      changes: t.cleared !== "RECONCILED" && wouldChange(t, actions),
      reconciled: t.cleared === "RECONCILED",
    })),
  };
}

function wouldChange(
  t: { categoryId: string | null; payeeId: string | null; memo: string | null; flagColor: string | null; account: { onBudget: boolean } },
  a: RuleActions,
) {
  return (
    (!!a.categoryId && t.account.onBudget && t.categoryId !== a.categoryId) ||
    (!!a.payeeId && t.payeeId !== a.payeeId) ||
    !!a.payeeName ||
    (!!a.memo && t.memo !== a.memo) ||
    (!!a.flagColor && t.flagColor !== a.flagColor)
  );
}

/**
 * Apply one rule to existing transactions (not undoable). Reconciled rows are left alone. Only
 * this rule's actions are applied; other rules don't run. A category that is hidden or deleted is
 * not applied.
 */
export async function applyRuleToExisting(ctx: Ctx, ruleId: string, since?: string) {
  const rule = await getWritableRule(ctx, ruleId);
  const spec = toSpec(rule);
  const a = await usableActions(rule.budgetId, spec.actions);
  const from = since ? new Date(`${since}T00:00:00Z`) : new Date(Date.now() - 365 * 86_400_000);
  const rows = (await candidateTransactions(rule.budgetId, from)).filter(
    (t) => t.cleared !== "RECONCILED" && ruleMatches(spec, subjectOf(t)) && wouldChange(t, a),
  );
  if (rows.length === 0) return { updated: 0 };
  await writeUntracked(rule.budgetId, async (tx, r) => {
    await r.trackMany("transaction", rows.map((t) => ({ id: t.id })));
    let payeeId = a.payeeId ?? null;
    if (!payeeId && a.payeeName?.trim()) {
      const name = a.payeeName.trim();
      const found = await tx.payee.findFirst({
        where: { budgetId: rule.budgetId, deletedAt: null, transferAccountId: null, name: { equals: name, mode: "insensitive" } },
      });
      payeeId = found?.id ?? (await tx.payee.create({ data: { id: await r.newId("payee"), budgetId: rule.budgetId, name } })).id;
    }
    const ids = rows.map((t) => t.id);
    const onBudgetIds = rows.filter((t) => t.account.onBudget).map((t) => t.id);
    if (a.categoryId) await tx.transaction.updateMany({ where: { id: { in: onBudgetIds } }, data: { categoryId: a.categoryId } });
    if (payeeId) await tx.transaction.updateMany({ where: { id: { in: ids } }, data: { payeeId } });
    if (a.memo) await tx.transaction.updateMany({ where: { id: { in: ids } }, data: { memo: a.memo } });
    if (a.flagColor) await tx.transaction.updateMany({ where: { id: { in: ids } }, data: { flagColor: a.flagColor } });
  });
  return { updated: rows.length };
}

/** Run rules on a subject (used by intake and manual entry). */
export const runRules = (rules: RuleSpec[], subject: RuleSubject) => applyRules(rules, subject);
