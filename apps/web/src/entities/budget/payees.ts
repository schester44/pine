// Payee management (not undoable; settings stay out of the budget's undo history): rename, categorization mode, rename rules for imports, combine, delete.
// Matching for rename rules is in @pine/budget payees.ts; intake.ts applies them to every
// incoming row before learned aliases and before Rules.
import { db, type Prisma } from "@pine/db";
import { normalizeDescription, renameMatches, type PayeeRenameOp, type RuleActions, type RuleCondition } from "@pine/budget";
import { NotFoundError, ValidationError } from "@/lib/errors";
import { writeUntracked, type Recorder } from "@pine/budget-server/history";
import { fromDateOnly, getReadableBudget, getWritableBudget, type Ctx } from "@pine/budget-server/budget-service";
import { loadMatcher, suggestFor } from "@pine/budget-server/intake";

type Tx = Prisma.TransactionClient;

export type PayeeCategoryMode = "HISTORY" | "FIXED" | "NONE";

/** All user payees (not transfer payees) with how often they're used. */
export async function listPayeesDetailed(ctx: Ctx, budgetId: string) {
  await getReadableBudget(ctx, budgetId);
  const [payees, counts, splitCounts] = await Promise.all([
    db.payee.findMany({
      where: { budgetId, deletedAt: null, transferAccountId: null },
      select: { id: true, name: true, categoryMode: true, _count: { select: { renameRules: true } } },
      orderBy: { name: "asc" },
    }),
    db.transaction.groupBy({ by: ["payeeId"], where: { budgetId, deletedAt: null, payeeId: { not: null } }, _count: true, _max: { date: true } }),
    db.subtransaction.groupBy({ by: ["payeeId"], where: { deletedAt: null, payeeId: { not: null }, transaction: { budgetId, deletedAt: null } }, _count: true }),
  ]);
  const used = new Map(counts.map((c) => [c.payeeId, { n: c._count, last: c._max.date }]));
  const splitUsed = new Map(splitCounts.map((c) => [c.payeeId, c._count]));
  return payees
    .map((p) => ({
      id: p.id,
      name: p.name,
      categoryMode: p.categoryMode,
      renameRules: p._count.renameRules,
      transactions: (used.get(p.id)?.n ?? 0) + (splitUsed.get(p.id) ?? 0),
      lastUsed: used.get(p.id)?.last ? fromDateOnly(used.get(p.id)!.last!) : null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

async function getPayeeRow(ctx: Ctx, id: string, write: boolean) {
  const payee = await db.payee.findFirst({ where: { id, deletedAt: null } });
  if (!payee) throw new NotFoundError("Payee not found");
  await (write ? getWritableBudget : getReadableBudget)(ctx, payee.budgetId);
  if (payee.transferAccountId) throw new ValidationError("Transfer payees can't be edited");
  return payee;
}

/** One payee's settings, rename rules, learned aliases and the category history would pick. */
export async function getPayee(ctx: Ctx, id: string, today: string) {
  const payee = await getPayeeRow(ctx, id, false);
  const [renameRules, aliases, transactions, splits, m] = await Promise.all([
    db.payeeRenameRule.findMany({ where: { payeeId: id }, orderBy: { createdAt: "asc" }, select: { id: true, op: true, value: true } }),
    db.payeeAlias.findMany({ where: { payeeId: id }, orderBy: { pattern: "asc" }, select: { id: true, pattern: true } }),
    db.transaction.count({ where: { payeeId: id, deletedAt: null } }),
    db.subtransaction.count({ where: { payeeId: id, deletedAt: null, transaction: { deletedAt: null } } }),
    loadMatcher(payee.budgetId),
  ]);
  const s = suggestFor(m, { payeeName: payee.name, amount: 0, date: today });
  const historyCategoryId = s.ranked[0]?.categoryId ?? null;
  return {
    id: payee.id,
    name: payee.name,
    categoryMode: payee.categoryMode,
    defaultCategoryId: payee.defaultCategoryId,
    transactions: transactions + splits,
    renameRules: renameRules as Array<{ id: string; op: PayeeRenameOp; value: string }>,
    aliases,
    history: {
      categoryId: historyCategoryId,
      categoryName: historyCategoryId ? (m.categoryName.get(historyCategoryId) ?? null) : null,
      confident: s.confident,
    },
  };
}

async function findByName(budgetId: string, name: string, exceptId?: string) {
  return db.payee.findFirst({
    where: { budgetId, deletedAt: null, transferAccountId: null, name: { equals: name, mode: "insensitive" }, ...(exceptId ? { NOT: { id: exceptId } } : {}) },
    select: { id: true, name: true },
  });
}

export async function updatePayee(
  ctx: Ctx,
  id: string,
  input: { name?: string; categoryMode?: PayeeCategoryMode; defaultCategoryId?: string | null },
) {
  const payee = await getPayeeRow(ctx, id, true);
  const name = input.name?.trim();
  if (input.name !== undefined && !name) throw new ValidationError("Name can't be empty");
  if (name && name !== payee.name) {
    const clash = await findByName(payee.budgetId, name, id);
    if (clash) throw new ValidationError(`"${clash.name}" already exists. Select both and use Combine.`);
  }
  const mode = input.categoryMode ?? payee.categoryMode;
  const categoryId = input.defaultCategoryId !== undefined ? input.defaultCategoryId : payee.defaultCategoryId;
  if (mode === "FIXED") {
    if (!categoryId) throw new ValidationError("Pick a category");
    const ok = await db.category.count({ where: { id: categoryId, budgetId: payee.budgetId, deletedAt: null, kind: { not: "CREDIT_CARD_PAYMENT" } } });
    if (!ok) throw new ValidationError("Unknown category");
  }
  await writeUntracked(payee.budgetId, async (tx, r) => {
    await r.track("payee", { id });
    await tx.payee.update({
      where: { id },
      data: { name: name ?? undefined, categoryMode: mode, defaultCategoryId: categoryId },
    });
  });
}

// ─── Rename rules ───────────────────────────────────────────────────────────

/**
 * What a rename rule would pull into `payeeId` today: other payees whose name matches (combined
 * whole) and transactions of other payees whose bank description matches (repointed one by one).
 */
async function renameTargets(budgetId: string, payeeId: string, rule: { op: PayeeRenameOp; value: string }) {
  const [payees, rows] = await Promise.all([
    db.payee.findMany({ where: { budgetId, deletedAt: null, transferAccountId: null, NOT: { id: payeeId } }, select: { id: true, name: true } }),
    db.transaction.findMany({
      where: {
        budgetId,
        deletedAt: null,
        transferAccountId: null,
        importedPayee: { not: null },
        OR: [{ payeeId: null }, { payeeId: { not: payeeId } }],
      },
      select: { id: true, payeeId: true, importedPayee: true },
    }),
  ]);
  const matchedPayees = payees.filter((p) => renameMatches(rule, p.name));
  const absorbed = new Set(matchedPayees.map((p) => p.id));
  const transactions = rows.filter((t) => !(t.payeeId && absorbed.has(t.payeeId)) && renameMatches(rule, t.importedPayee));
  return { payees: matchedPayees, transactionIds: transactions.map((t) => t.id) };
}

export async function previewRenameRule(ctx: Ctx, payeeId: string, rule: { op: PayeeRenameOp; value: string }) {
  const payee = await getPayeeRow(ctx, payeeId, false);
  if (!rule.value.trim()) return { payees: [], transactions: 0 };
  const t = await renameTargets(payee.budgetId, payeeId, rule);
  const counts = await db.transaction.groupBy({
    by: ["payeeId"],
    where: { payeeId: { in: t.payees.map((p) => p.id) }, deletedAt: null },
    _count: true,
  });
  const n = new Map(counts.map((c) => [c.payeeId, c._count]));
  return {
    payees: t.payees.map((p) => ({ ...p, transactions: n.get(p.id) ?? 0 })).sort((a, b) => b.transactions - a.transactions),
    transactions: t.transactionIds.length,
  };
}

export async function addRenameRule(
  ctx: Ctx,
  payeeId: string,
  input: { op: PayeeRenameOp; value: string; applyExisting?: boolean },
) {
  const payee = await getPayeeRow(ctx, payeeId, true);
  const value = input.value.trim();
  if (!value) throw new ValidationError("Enter the text to match");
  const dup = await db.payeeRenameRule.findFirst({
    where: { budgetId: payee.budgetId, op: input.op, value: { equals: value, mode: "insensitive" } },
    include: { payee: { select: { name: true } } },
  });
  if (dup) throw new ValidationError(dup.payeeId === payeeId ? "That rule already exists" : `That rule already renames to ${dup.payee.name}`);
  const targets = input.applyExisting ? await renameTargets(payee.budgetId, payeeId, { op: input.op, value }) : null;
  await writeUntracked(payee.budgetId, async (tx, r) => {
    await tx.payeeRenameRule.create({
      data: { id: await r.newId("payeeRenameRule"), budgetId: payee.budgetId, payeeId, op: input.op, value },
    });
    if (!targets) return;
    if (targets.payees.length) await combineTx(tx, r, payee.budgetId, targets.payees.map((p) => p.id), payeeId);
    if (targets.transactionIds.length) {
      await r.trackMany("transaction", targets.transactionIds.map((id) => ({ id })));
      await tx.transaction.updateMany({ where: { id: { in: targets.transactionIds } }, data: { payeeId } });
    }
  });
  return { combined: targets?.payees.length ?? 0, moved: targets?.transactionIds.length ?? 0 };
}

export async function deleteRenameRule(ctx: Ctx, id: string) {
  const rule = await db.payeeRenameRule.findUnique({ where: { id }, include: { payee: { select: { name: true } } } });
  if (!rule) throw new NotFoundError("Rule not found");
  await getWritableBudget(ctx, rule.budgetId);
  await writeUntracked(rule.budgetId, async (tx, r) => {
    await r.track("payeeRenameRule", { id });
    await tx.payeeRenameRule.delete({ where: { id } });
  });
}

export async function deleteAlias(ctx: Ctx, id: string) {
  const alias = await db.payeeAlias.findUnique({ where: { id } });
  if (!alias) throw new NotFoundError("Alias not found");
  await getWritableBudget(ctx, alias.budgetId);
  await writeUntracked(alias.budgetId, async (tx, r) => {
    await r.track("payeeAlias", { id });
    await tx.payeeAlias.delete({ where: { id } });
  });
}

// ─── Combine / delete ───────────────────────────────────────────────────────

/**
 * Move everything from `sourceIds` onto `targetId` and soft-delete the sources: transactions,
 * splits, scheduled transactions, learned aliases, rename rules and payee ids inside Rules. Each
 * source's name is kept as a learned alias so future imports of it land on the target.
 */
async function combineTx(tx: Tx, r: Recorder, budgetId: string, sourceIds: string[], targetId: string) {
  const ids = sourceIds.filter((id) => id !== targetId);
  if (ids.length === 0) return;
  const [sources, txns, splits, aliases, renames, rules, sched] = await Promise.all([
    tx.payee.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }),
    tx.transaction.findMany({ where: { payeeId: { in: ids } }, select: { id: true } }),
    tx.subtransaction.findMany({ where: { payeeId: { in: ids } }, select: { id: true } }),
    tx.payeeAlias.findMany({ where: { payeeId: { in: ids } }, select: { id: true } }),
    tx.payeeRenameRule.findMany({ where: { payeeId: { in: ids } }, select: { id: true } }),
    tx.rule.findMany({ where: { budgetId }, select: { id: true, conditions: true, actions: true } }),
    tx.scheduledTransaction.findMany({ where: { payeeId: { in: ids } }, select: { id: true } }),
  ]);
  if (sched.length) throw new ValidationError("A payee has scheduled transactions; can't combine yet");

  await r.trackMany("transaction", txns);
  await r.trackMany("subtransaction", splits);
  await r.trackMany("payeeAlias", aliases);
  await r.trackMany("payeeRenameRule", renames);
  await r.trackMany("payee", ids.map((id) => ({ id })));
  if (txns.length) await tx.transaction.updateMany({ where: { id: { in: txns.map((t) => t.id) } }, data: { payeeId: targetId } });
  if (splits.length) await tx.subtransaction.updateMany({ where: { id: { in: splits.map((s) => s.id) } }, data: { payeeId: targetId } });
  if (aliases.length) await tx.payeeAlias.updateMany({ where: { id: { in: aliases.map((a) => a.id) } }, data: { payeeId: targetId } });
  if (renames.length) await tx.payeeRenameRule.updateMany({ where: { id: { in: renames.map((a) => a.id) } }, data: { payeeId: targetId } });

  // Rules refer to payees by id (not a foreign key); point them at the target.
  const idSet = new Set(ids);
  for (const rule of rules) {
    const conditions = rule.conditions as RuleCondition[];
    const actions = rule.actions as RuleActions;
    let changed = false;
    const nextConditions = conditions.map((c) => {
      if (c.field === "payee" && c.op !== "contains" && idSet.has(c.value)) {
        changed = true;
        return { ...c, value: targetId };
      }
      return c;
    });
    const nextActions = actions.payeeId && idSet.has(actions.payeeId) ? ((changed = true), { ...actions, payeeId: targetId }) : actions;
    if (!changed) continue;
    await r.track("rule", { id: rule.id });
    await tx.rule.update({
      where: { id: rule.id },
      data: { conditions: nextConditions as Prisma.InputJsonValue, actions: nextActions as Prisma.InputJsonValue },
    });
  }

  // Remember the old names so future imports of them resolve to the target.
  const target = await tx.payee.findUniqueOrThrow({ where: { id: targetId }, select: { name: true } });
  const targetKey = normalizeDescription(target.name);
  for (const s of sources) {
    const pattern = normalizeDescription(s.name).slice(0, 255);
    if (!pattern || pattern === targetKey) continue;
    const existing = await tx.payeeAlias.findUnique({ where: { budgetId_pattern: { budgetId, pattern } } });
    if (existing) {
      await r.track("payeeAlias", { id: existing.id });
      await tx.payeeAlias.update({ where: { id: existing.id }, data: { payeeId: targetId } });
    } else {
      await tx.payeeAlias.create({ data: { id: await r.newId("payeeAlias"), budgetId, pattern, payeeId: targetId } });
    }
  }
  await tx.payee.updateMany({ where: { id: { in: ids } }, data: { deletedAt: new Date() } });
}

/**
 * Combine payees into one. `targetId` keeps its settings; `name` optionally renames it (an
 * existing payee with that name among the selection becomes the target).
 */
export async function combinePayees(
  ctx: Ctx,
  budgetId: string,
  input: { ids: string[]; targetId: string; name?: string; renameRule?: { op: PayeeRenameOp; value: string } },
) {
  await getWritableBudget(ctx, budgetId);
  const all = [...new Set([...input.ids, input.targetId])];
  const payees = await db.payee.findMany({ where: { id: { in: all }, budgetId, deletedAt: null, transferAccountId: null } });
  if (payees.length !== all.length) throw new ValidationError("Unknown payee");
  if (all.length < 2) throw new ValidationError("Select at least two payees");
  const name = input.name?.trim();
  if (name) {
    const clash = await findByName(budgetId, name, input.targetId);
    if (clash && !all.includes(clash.id)) throw new ValidationError(`"${clash.name}" already exists; include it in the selection`);
  }
  const target = payees.find((p) => p.id === input.targetId)!;
  await writeUntracked(budgetId, async (tx, r) => {
    await combineTx(tx, r, budgetId, all, input.targetId);
    if (name && name !== target.name) {
      await r.track("payee", { id: input.targetId });
      await tx.payee.update({ where: { id: input.targetId }, data: { name } });
    }
    // Optionally rename future imports onto the combined payee in the same step.
    const value = input.renameRule?.value.trim();
    if (input.renameRule && value) {
      const dup = await tx.payeeRenameRule.findFirst({ where: { budgetId, op: input.renameRule.op, value: { equals: value, mode: "insensitive" } } });
      if (dup) {
        await r.track("payeeRenameRule", { id: dup.id });
        await tx.payeeRenameRule.update({ where: { id: dup.id }, data: { payeeId: input.targetId } });
      } else {
        await tx.payeeRenameRule.create({
          data: { id: await r.newId("payeeRenameRule"), budgetId, payeeId: input.targetId, op: input.renameRule.op, value },
        });
      }
    }
  });
}

/** Delete payees that have no transactions. */
export async function deletePayees(ctx: Ctx, budgetId: string, ids: string[]) {
  await getWritableBudget(ctx, budgetId);
  const payees = await db.payee.findMany({ where: { id: { in: ids }, budgetId, deletedAt: null, transferAccountId: null }, select: { id: true } });
  if (payees.length !== ids.length) throw new ValidationError("Unknown payee");
  const [used, usedSplit] = await Promise.all([
    db.transaction.count({ where: { payeeId: { in: ids }, deletedAt: null } }),
    db.subtransaction.count({ where: { payeeId: { in: ids }, deletedAt: null } }),
  ]);
  if (used + usedSplit > 0) throw new ValidationError("Only payees without transactions can be deleted. Combine the others instead.");
  await writeUntracked(budgetId, async (tx, r) => {
    await r.trackMany("payee", ids.map((id) => ({ id })));
    await tx.payee.updateMany({ where: { id: { in: ids } }, data: { deletedAt: new Date() } });
  });
}
