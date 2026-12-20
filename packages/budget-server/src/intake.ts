// Transaction intake: the one path every external source (file import now, bank sync later) uses
// to bring transactions in. Sources produce IntakeRows; this module skips duplicates, links rows to
// manually entered transactions, resolves payees, suggests categories from history (learned
// matching, @pine/budget matching.ts) and creates the rest unapproved.
//
// Learning happens without extra bookkeeping: categories are learned from every categorized
// transaction in the budget; payee renames are learned as PayeeAlias rows when an imported row is
// approved or its payee edited.
import { db, type Prisma } from "@pine/db";
import {
  buildCategoryModel,
  buildPayeeIndex,
  importIds,
  isConfident,
  matchExisting,
  matchPayeeRename,
  normalizeDescription,
  resolvePayee,
  suggestCategory,
  type FlagColorName,
  type IntakeRow,
  type PayeeRenameSpec,
} from "@pine/budget";
import { NotFoundError, ValidationError } from "./errors";
import { budgetRevision, record, writeUntracked, type Recorder } from "./history";
import { loadRules, runRules } from "./rules";
import {
  createTransactionTx,
  fromDateOnly,
  getReadableBudget,
  getWritableBudget,
  toDateOnly,
  validateTransaction,
  type Ctx,
  type TransactionInput,
} from "./budget-service";

type Tx = Prisma.TransactionClient;

/** How far apart (days) an imported row and a manual entry can be and still be the same transaction. */
const MATCH_DAYS = 5;

// ─── Matcher (learned from the budget's history) ────────────────────────────

export type Matcher = Awaited<ReturnType<typeof buildMatcher>>;

// Cached per budget; any recorded change (new ChangeSet seq, or an undo/redo flipping one) or an
// untracked settings write (budgetRevision) rebuilds it.
const cache = new Map<string, { stamp: string; matcher: Promise<Matcher> }>();

export async function loadMatcher(budgetId: string): Promise<Matcher> {
  const [last, undone, payees] = await Promise.all([
    db.changeSet.findFirst({ where: { budgetId }, orderBy: { seq: "desc" }, select: { seq: true } }),
    db.changeSet.count({ where: { budgetId, undone: true } }),
    // Scheduled bank syncs run in the worker and write no ChangeSet; the payees they create must
    // still be seen here, or the next import would create them again.
    db.payee.count({ where: { budgetId } }),
  ]);
  const stamp = `${last?.seq ?? 0}:${undone}:${payees}:${budgetRevision(budgetId)}`;
  const hit = cache.get(budgetId);
  if (hit?.stamp === stamp) return hit.matcher;
  const matcher = buildMatcher(budgetId);
  cache.set(budgetId, { stamp, matcher });
  matcher.catch(() => cache.delete(budgetId));
  return matcher;
}

/** Load what the matcher learns from: payees, aliases, and every categorized transaction. */
async function buildMatcher(budgetId: string) {
  const [payees, aliases, renames, categories, lines, splitLines] = await Promise.all([
    db.payee.findMany({
      where: { budgetId, deletedAt: null },
      select: { id: true, name: true, transferAccountId: true, categoryMode: true, defaultCategoryId: true },
    }),
    db.payeeAlias.findMany({ where: { budgetId }, select: { pattern: true, payeeId: true } }),
    db.payeeRenameRule.findMany({ where: { budgetId, payee: { deletedAt: null } }, select: { payeeId: true, op: true, value: true } }),
    db.category.findMany({
      where: { budgetId, deletedAt: null, hidden: false, kind: { not: "CREDIT_CARD_PAYMENT" }, group: { hidden: false, deletedAt: null } },
      select: { id: true, name: true, kind: true },
    }),
    db.transaction.findMany({
      where: { budgetId, deletedAt: null, approved: true, categoryId: { not: null }, payeeId: { not: null } },
      select: { amount: true, date: true, categoryId: true, importedCategory: true, payee: { select: { name: true } } },
    }),
    db.subtransaction.findMany({
      where: { deletedAt: null, categoryId: { not: null }, transaction: { budgetId, deletedAt: null, approved: true, payeeId: { not: null } } },
      select: { amount: true, categoryId: true, transaction: { select: { date: true, payee: { select: { name: true } } } } },
    }),
  ]);
  const rules = await loadRules(budgetId);
  const allowed = new Set(categories.map((c) => c.id));
  const model = buildCategoryModel([
    ...lines.map((t) => ({
      payeeName: t.payee!.name,
      importedCategory: t.importedCategory,
      categoryId: t.categoryId!,
      amount: t.amount,
      date: fromDateOnly(t.date),
    })),
    ...splitLines.map((s) => ({
      payeeName: s.transaction.payee!.name,
      categoryId: s.categoryId!,
      amount: s.amount,
      date: fromDateOnly(s.transaction.date),
    })),
  ]);
  const payeeById = new Map(payees.map((p) => [p.id, p]));
  return {
    rules,
    renames: renames as PayeeRenameSpec[],
    payees: payeeById,
    // Transfer payees resolve too (a learned "ACH PAYMENT" → "Transfer : PNC Checking").
    index: buildPayeeIndex(payees, aliases),
    model,
    categoryName: new Map(categories.map((c) => [c.id, c.kind === "READY_TO_ASSIGN" ? "Ready to Assign" : c.name])),
    allowed: (id: string) => allowed.has(id),
  };
}

/** Category suggestion for manual entry (payee typed in the register). */
export async function suggestCategoryFor(
  ctx: Ctx,
  input: { budgetId: string; accountId?: string | null; payeeName: string; amount: number | null; date: string },
) {
  await getReadableBudget(ctx, input.budgetId);
  const m = await loadMatcher(input.budgetId);
  const name = (id: string) => m.categoryName.get(id) ?? "";
  // A rule decides outright; learned suggestions are only used when no rule sets the category.
  const renamed = matchPayeeRename(m.renames, [input.payeeName]);
  const p = renamed ? ({ kind: "existing", payeeId: renamed.payeeId } as const) : resolvePayee({ description: input.payeeName }, m.index);
  const ruled = runRules(m.rules, {
    accountId: input.accountId ?? "",
    amount: input.amount ?? 0,
    description: null,
    payeeId: p.kind === "existing" ? p.payeeId : null,
    payeeName: input.payeeName,
    importedCategory: null,
  });
  if (ruled.categoryId && m.allowed(ruled.categoryId)) {
    return { categoryId: ruled.categoryId, byRule: true, alternatives: [{ id: ruled.categoryId, name: name(ruled.categoryId) }] };
  }
  const known = p.kind === "existing" ? m.payees.get(p.payeeId) : undefined;
  if (known?.categoryMode === "FIXED" && known.defaultCategoryId && m.allowed(known.defaultCategoryId)) {
    return { categoryId: known.defaultCategoryId, byRule: true, alternatives: [{ id: known.defaultCategoryId, name: name(known.defaultCategoryId) }] };
  }
  if (known?.categoryMode === "NONE") return { categoryId: null, byRule: false, alternatives: [] };
  const s = suggestFor(m, { payeeName: known?.name ?? input.payeeName, amount: input.amount ?? 0, date: input.date });
  return {
    categoryId: s.confident ? s.categoryId : null,
    byRule: false,
    alternatives: s.ranked.map((r) => ({ id: r.categoryId, name: name(r.categoryId) })),
  };
}

export function suggestFor(m: Matcher, q: { payeeName: string | null; importedCategory?: string | null; amount: number; date: string }) {
  const s = suggestCategory(m.model, q, m.allowed);
  return { ...s, confident: isConfident(s) };
}

/** Remember that a bank description means this payee (used by every future intake). */
export async function learnPayeeAlias(tx: Tx, r: Recorder, budgetId: string, description: string, payeeId: string) {
  const pattern = normalizeDescription(description).slice(0, 255);
  if (!pattern) return;
  const existing = await tx.payeeAlias.findUnique({ where: { budgetId_pattern: { budgetId, pattern } } });
  if (existing?.payeeId === payeeId) return;
  // Not worth an alias when the payee's own name already normalizes to the same thing.
  const payee = await tx.payee.findUnique({ where: { id: payeeId }, select: { name: true } });
  if (!existing && payee && normalizeDescription(payee.name) === pattern) return;
  if (existing) {
    await r.track("payeeAlias", { id: existing.id });
    await tx.payeeAlias.update({ where: { id: existing.id }, data: { payeeId } });
  } else {
    await tx.payeeAlias.create({ data: { id: await r.newId("payeeAlias"), budgetId, pattern, payeeId } });
  }
}

// ─── Planning ───────────────────────────────────────────────────────────────

export type IntakePlanRow = {
  row: IntakeRow;
  importId: string;
  status: "duplicate" | "matched" | "new";
  /** For "matched": the existing transaction it links to. */
  matchedId: string | null;
  matched: { date: string; payeeName: string | null; categoryName: string | null } | null;
  payee: { id: string | null; name: string; isNew: boolean; transferAccountId: string | null };
  category: {
    id: string | null;
    name: string | null;
    confident: boolean;
    /** Set by a rule (always wins over learned suggestions). */
    byRule: boolean;
    alternatives: Array<{ id: string; name: string }>;
  };
  memo: string | null;
  flagColor: FlagColorName | null;
  /** Rules that changed this row. */
  rulesApplied: number;
};

async function getImportAccount(ctx: Ctx, accountId: string, write: boolean) {
  const account = await db.budgetAccount.findFirst({ where: { id: accountId, deletedAt: null } });
  if (!account) throw new NotFoundError("Account not found");
  await (write ? getWritableBudget : getReadableBudget)(ctx, account.budgetId);
  if (account.closed) throw new ValidationError("Account is closed");
  return account;
}

/** Decide what each incoming row becomes. Pure read; used by preview and by ingest. */
async function plan(accountId: string, budgetId: string, onBudget: boolean, rows: IntakeRow[], source: string, freshMatcher = false) {
  const ids = importIds(rows, source);
  const dates = rows.map((r) => r.date).sort();
  const lo = new Date(Date.parse(`${dates[0]}T00:00:00Z`) - MATCH_DAYS * 86_400_000);
  const hi = new Date(Date.parse(`${dates.at(-1)}T00:00:00Z`) + MATCH_DAYS * 86_400_000);

  const [already, imported, candidates, m] = await Promise.all([
    // Deleted rows count: deleting an imported transaction means "don't bring it back".
    db.transaction.findMany({ where: { accountId, importId: { in: ids } }, select: { importId: true } }),
    // Rows already imported in this date range, for the fallback check below.
    db.transaction.findMany({
      where: { accountId, importId: { not: null }, date: { gte: toDateOnly(dates[0]!), lte: toDateOnly(dates.at(-1)!) } },
      select: { importId: true, date: true, amount: true, importedPayee: true },
    }),
    db.transaction.findMany({
      where: { accountId, deletedAt: null, importId: null, date: { gte: lo, lte: hi } },
      select: { id: true, date: true, amount: true, payee: { select: { name: true } }, category: { select: { name: true } } },
    }),
    // Background workers don't see the web process's untracked settings revisions.
    freshMatcher ? buildMatcher(budgetId) : loadMatcher(budgetId),
  ]);
  const seen = new Set(already.map((a) => a.importId));
  const fresh = rows.map((_, i) => !seen.has(ids[i]!));
  // Fallback for sources whose ids aren't stable (some SimpleFIN banks re-key transactions): a row
  // whose date, amount and raw description match an already-imported row is a duplicate. Counted
  // per key, so two identical coffees on one day still import as two.
  const keyOf = (date: string, amount: number, desc: string | null) => `${date}|${amount}|${(desc ?? "").toLowerCase().replace(/\s+/g, " ").trim()}`;
  const batchIds = new Set(ids);
  const spare = new Map<string, number>();
  for (const t of imported) {
    if (batchIds.has(t.importId!)) continue; // already counted as a direct id match
    const k = keyOf(fromDateOnly(t.date), t.amount, t.importedPayee);
    spare.set(k, (spare.get(k) ?? 0) + 1);
  }
  rows.forEach((r, i) => {
    if (!fresh[i]) return;
    const k = keyOf(r.date, r.amount, r.description.slice(0, 500));
    const n = spare.get(k) ?? 0;
    if (n > 0) {
      fresh[i] = false;
      spare.set(k, n - 1);
    }
  });
  const freshIdx = rows.map((_, i) => i).filter((i) => fresh[i]);
  const matchIds = matchExisting(
    freshIdx.map((i) => rows[i]!),
    candidates.map((c) => ({ id: c.id, date: fromDateOnly(c.date), amount: c.amount, payeeName: c.payee?.name ?? null })),
    MATCH_DAYS,
  );
  const matchOf = new Map(freshIdx.map((i, k) => [i, matchIds[k] ?? null]));
  const candById = new Map(candidates.map((c) => [c.id, c]));

  return rows.map((row, i): IntakePlanRow => {
    const matchedId = matchOf.get(i) ?? null;
    const status = !fresh[i] ? "duplicate" : matchedId ? "matched" : "new";
    // The user's renaming rules (Payees page) come first, then learned aliases and names.
    const renamed = matchPayeeRename(m.renames, [row.description, row.payeeHint]);
    const p = renamed && m.payees.has(renamed.payeeId) ? ({ kind: "existing", payeeId: renamed.payeeId } as const) : resolvePayee(row, m.index);
    let payee: IntakePlanRow["payee"];
    if (p.kind === "existing" && m.payees.get(p.payeeId)?.transferAccountId !== accountId) {
      const known = m.payees.get(p.payeeId)!;
      payee = { id: known.id, name: known.name, isNew: false, transferAccountId: known.transferAccountId };
    } else {
      payee = { id: null, name: p.kind === "new" ? p.name : row.description, isNew: true, transferAccountId: null };
    }
    // User rules run first: they may rename the payee and their category always wins.
    const ruled = runRules(m.rules, {
      accountId,
      amount: row.amount,
      description: row.description,
      payeeId: payee.id,
      payeeName: payee.name,
      importedCategory: row.importedCategory ?? null,
    });
    if (ruled.payeeId && m.payees.has(ruled.payeeId) && m.payees.get(ruled.payeeId)!.transferAccountId !== accountId) {
      const known = m.payees.get(ruled.payeeId)!;
      payee = { id: known.id, name: known.name, isNew: false, transferAccountId: known.transferAccountId };
    } else if (ruled.payeeName) {
      const k = normalizeDescription(ruled.payeeName);
      const known = m.index.byKey.get(k);
      payee = known
        ? { id: known.id, name: known.name, isNew: false, transferAccountId: m.payees.get(known.id)?.transferAccountId ?? null }
        : { id: null, name: ruled.payeeName, isNew: true, transferAccountId: null };
    }
    // Categories apply only when money leaves/enters the budget.
    const transferOnBudget = payee.transferAccountId ? true : false;
    const name = (id: string) => m.categoryName.get(id) ?? "";
    let category: IntakePlanRow["category"] = { id: null, name: null, confident: false, byRule: false, alternatives: [] };
    if (onBudget && !transferOnBudget) {
      const settings = payee.id ? m.payees.get(payee.id) : undefined;
      if (ruled.categoryId && m.allowed(ruled.categoryId)) {
        category = { id: ruled.categoryId, name: name(ruled.categoryId), confident: true, byRule: true, alternatives: [] };
      } else if (settings?.categoryMode === "FIXED" && settings.defaultCategoryId && m.allowed(settings.defaultCategoryId)) {
        // "Always use my choice" on the Payees page.
        const id = settings.defaultCategoryId;
        category = { id, name: name(id), confident: true, byRule: true, alternatives: [] };
      } else if (settings?.categoryMode === "NONE") {
        // "Do not auto-categorize": leave it for the user.
      } else {
        const s = suggestFor(m, { payeeName: payee.name, importedCategory: row.importedCategory, amount: row.amount, date: row.date });
        category = {
          id: s.confident ? s.categoryId : null,
          name: s.confident && s.categoryId ? name(s.categoryId) : null,
          confident: s.confident,
          byRule: false,
          alternatives: s.ranked.map((r) => ({ id: r.categoryId, name: name(r.categoryId) })),
        };
      }
    }
    const c = matchedId ? candById.get(matchedId) : undefined;
    return {
      row,
      importId: ids[i]!,
      status,
      matchedId,
      matched: c ? { date: fromDateOnly(c.date), payeeName: c.payee?.name ?? null, categoryName: c.category?.name ?? null } : null,
      payee,
      category,
      memo: ruled.memo ?? row.memo ?? null,
      flagColor: ruled.flagColor ?? null,
      rulesApplied: ruled.applied.length,
    };
  });
}

/** What an import would do, without writing anything. */
export async function previewIntake(ctx: Ctx, input: { accountId: string; rows: IntakeRow[]; source: string }) {
  const account = await getImportAccount(ctx, input.accountId, false);
  if (input.rows.length === 0) return [];
  return plan(account.id, account.budgetId, account.onBudget, input.rows, input.source);
}

/**
 * Bring rows into an account (one undo step). New rows arrive unapproved with their suggested payee
 * and (when confident) category; rows matching a manual entry mark it cleared and link it so the
 * same row is never imported twice. `undoable: false` (scheduled bank sync) keeps the write out of
 * the undo history.
 */
export async function ingestTransactions(
  ctx: Ctx,
  input: { accountId: string; rows: IntakeRow[]; source: string; label?: string; freshMatcher?: boolean; undoable?: boolean },
) {
  const account = await getImportAccount(ctx, input.accountId, true);
  if (input.rows.length === 0) return { created: 0, matched: 0, duplicates: 0 };
  const planned = await plan(account.id, account.budgetId, account.onBudget, input.rows, input.source, input.freshMatcher);
  const created = planned.filter((p) => p.status === "new");
  const matched = planned.filter((p) => p.status === "matched");

  // Validate transfers up front (outside the DB transaction, like manual entry).
  const prepared: Array<{ p: IntakePlanRow; txn: TransactionInput; v: Awaited<ReturnType<typeof validateTransaction>> }> = [];
  for (const p of created) {
    const txn: TransactionInput = {
      budgetId: account.budgetId,
      accountId: account.id,
      date: p.row.date,
      amount: p.row.amount,
      payeeId: p.payee.transferAccountId ? null : p.payee.id,
      payeeName: p.payee.isNew ? p.payee.name : null,
      transferAccountId: p.payee.transferAccountId,
      categoryId: p.category.id,
      memo: p.memo,
      flagColor: p.flagColor,
      cleared: p.row.cleared === false ? ("UNCLEARED" as const) : ("CLEARED" as const),
    };
    prepared.push({ p, txn, v: await validateTransaction(account.budgetId, txn) });
  }

  const label = input.label ?? `Import ${created.length} transaction${created.length === 1 ? "" : "s"} into ${account.name}`;
  const write = (fn: Parameters<typeof record<void>>[3]) =>
    input.undoable === false ? writeUntracked(account.budgetId, fn) : record(ctx, account.budgetId, label, fn);
  await write(async (tx, r) => {
    for (const { p, txn, v } of prepared) {
      await createTransactionTx(tx, r, ctx, txn, v, undefined, {
        approved: false,
        importId: p.importId,
        importedPayee: p.row.description.slice(0, 500),
        importedCategory: p.row.importedCategory?.slice(0, 255) ?? null,
      });
    }
    for (const p of matched) {
      await r.track("transaction", { id: p.matchedId! });
      const existing = await tx.transaction.findUniqueOrThrow({ where: { id: p.matchedId! }, select: { cleared: true } });
      await tx.transaction.update({
        where: { id: p.matchedId! },
        data: {
          importId: p.importId,
          importedPayee: p.row.description.slice(0, 500),
          importedCategory: p.row.importedCategory?.slice(0, 255) ?? null,
          cleared: existing.cleared === "RECONCILED" || p.row.cleared === false ? undefined : "CLEARED",
        },
      });
    }
  });
  return { created: created.length, matched: matched.length, duplicates: planned.length - created.length - matched.length };
}

// ─── Approval ───────────────────────────────────────────────────────────────

/** Approve imported transactions (and their transfer pairs) and learn their payees. */
export async function approveTransactions(ctx: Ctx, input: { budgetId: string; ids?: string[]; accountId?: string }) {
  await getWritableBudget(ctx, input.budgetId);
  if (!input.ids && !input.accountId) throw new ValidationError("Nothing to approve");
  const rows = await db.transaction.findMany({
    where: {
      budgetId: input.budgetId,
      deletedAt: null,
      approved: false,
      ...(input.ids ? { id: { in: input.ids } } : {}),
      ...(input.accountId ? { accountId: input.accountId } : {}),
    },
    select: { id: true, transferTransactionId: true, payeeId: true, importedPayee: true },
  });
  if (rows.length === 0) return { approved: 0 };
  const ids = [...rows.map((r) => r.id), ...(rows.map((r) => r.transferTransactionId).filter(Boolean) as string[])];
  await record(ctx, input.budgetId, `Approve ${rows.length} transaction${rows.length === 1 ? "" : "s"}`, async (tx, r) => {
    await r.trackMany("transaction", ids.map((id) => ({ id })));
    await tx.transaction.updateMany({ where: { id: { in: ids } }, data: { approved: true } });
    for (const t of rows) {
      if (t.importedPayee && t.payeeId) await learnPayeeAlias(tx, r, input.budgetId, t.importedPayee, t.payeeId);
    }
  });
  return { approved: rows.length };
}

// ─── Saved import settings ──────────────────────────────────────────────────

export async function saveImportMapping(ctx: Ctx, accountId: string, mapping: Prisma.InputJsonValue) {
  const account = await getImportAccount(ctx, accountId, true);
  await db.budgetAccount.update({ where: { id: account.id }, data: { importMapping: mapping } });
}

export async function getImportSettings(ctx: Ctx, accountId: string) {
  const account = await getImportAccount(ctx, accountId, false);
  const last = await db.transaction.findFirst({
    where: { accountId, importId: { not: null }, deletedAt: null },
    orderBy: { date: "desc" },
    select: { date: true },
  });
  return { mapping: account.importMapping, lastImportedDate: last ? fromDateOnly(last.date) : null };
}

// Re-exported for callers that build rows by hand (tests, scripts).
export { toDateOnly };
