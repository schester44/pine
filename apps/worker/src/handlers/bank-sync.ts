import { db } from "@pine/db";
import { decimalToCents, epochToDate, holdingsValue, parseHoldings, sameHoldings, sfinErrors, sfinRows, type Holding, type SfinAccount, type SfinHolding } from "@pine/budget";
import { type Ctx } from "@pine/budget-server/access";
import { fromDateOnly, listAccounts, toDateOnly } from "@pine/budget-server/budget-service";
import { ValidationError } from "@pine/budget-server/errors";
import { record, writeUntracked } from "@pine/budget-server/history";
import { ingestTransactions } from "@pine/budget-server/intake";
import { clean, DAY, fetchRange, normalizeBalance, SimplefinUnavailable, TIME_ZONE, upsertLinks } from "@pine/budget-server/simplefin";
import { bankSyncQueue, bankSyncSweepQueue } from "@pine/queues";
import { decryptSecret } from "../lib/secrets";
import { logger } from "../lib/logger";

const SIX_HOURS = 6 * 3_600_000;
const OVERLAP_DAYS = 14;
const automaticSyncEnabled = () => process.env.PINE_BANK_SYNC !== "off";

function dueAttempts() {
  return [{ lastAttemptAt: null }, { lastAttemptAt: { lt: new Date(Date.now() - SIX_HOURS) } }];
}

export async function registerBankSyncJobs() {
  await bankSyncQueue.work(async ({ data, retryCount, signal }) => {
    if (!data.manual && !automaticSyncEnabled()) return;
    const result = await syncConnection(data.connectionId, data.manual || retryCount > 0, data.manual, signal);
    logger.info({
      msg: "Bank sync finished", connectionId: data.connectionId,
      imported: result.imported, matched: result.matched, adjusted: result.adjusted,
      errorCount: result.errors.length,
    });
    return result;
  });
  await bankSyncSweepQueue.work(async () => {
    if (!automaticSyncEnabled()) return;
    const due = await db.bankConnection.findMany({
      where: { provider: "simplefin", budget: { deletedAt: null }, OR: dueAttempts() },
      select: { id: true },
    });
    for (const { id } of due) {
      await bankSyncQueue.send({ connectionId: id, manual: false }, { singletonKey: id });
    }
  });
  if (automaticSyncEnabled()) await bankSyncSweepQueue.schedule({ cron: "*/30 * * * *" });
}

/**
 * `undoable`: a sync the user asked for goes into the budget's undo history like any other action.
 * Scheduled syncs don't: they would take over ⌘Z, clear the redo stack and use up the history.
 */
async function syncConnection(connectionId: string, ignoreCadence: boolean, undoable: boolean, signal: AbortSignal) {
  const out = { imported: 0, matched: 0, adjusted: 0, errors: [] as string[] };
  const active = await db.bankConnection.updateMany({
    where: {
      id: connectionId, provider: "simplefin", budget: { deletedAt: null },
      ...(ignoreCadence ? {} : { OR: dueAttempts() }),
    },
    data: { lastAttemptAt: new Date() },
  });
  if (!active.count) return out;
  const conn = await db.bankConnection.findUnique({
    where: { id: connectionId },
    include: { accounts: { include: { account: true } }, budget: true },
  });
  if (!conn || conn.budget.deletedAt) return out;
  const ctx: Ctx = { userId: conn.budget.ownerId, organizationId: conn.budget.organizationId };
  try {
    const accessUrl = decryptSecret(Buffer.from(conn.secretCt), Buffer.from(conn.secretNonce)).toString("utf8");
    const linked = conn.accounts.filter((l) => l.account && !l.account.deletedAt && !l.account.closed);
    const now = Date.now();
    const starts = linked
      .filter((l) => l.mode === "transactions")
      .map((l) => Math.max(l.syncFrom.getTime(), (l.lastSyncedAt?.getTime() ?? 0) - OVERLAP_DAYS * DAY));
    // From the earliest point any linked account still needs, at most ~6 months back.
    const start = new Date(Math.max(Math.min(now - 7 * DAY, ...starts), now - 180 * DAY));
    const set = await fetchRange(accessUrl, start, signal);
    out.errors.push(...sfinErrors(set).map(clean));
    signal.throwIfAborted();
    out.errors.push(...(await upsertLinks(conn.id, set)));

    const byExternal = new Map(set.accounts.map((a) => [a.id, a]));
    for (const link of linked) {
      signal.throwIfAborted();
      const bank = byExternal.get(link.externalId);
      const account = link.account!;
      if (!bank) continue;
      try {
        if (link.mode === "transactions") {
          const rows = sfinRows(bank, { syncFrom: fromDateOnly(link.syncFrom), flip: link.flipAmounts, timeZone: TIME_ZONE });
          if (rows.length) {
            const r = await ingestTransactions(ctx, { accountId: account.id, rows, source: "simplefin", label: `Sync ${account.name}`, freshMatcher: true, undoable });
            out.imported += r.created;
            out.matched += r.matched;
          }
        } else {
          out.adjusted += await followBalance(ctx, conn.budgetId, account, normalizeBalance(decimalToCents(bank.balance), account.type), bank["balance-date"], undoable);
        }
        await saveHoldings(conn.budgetId, account.id, link.id, bank);
        await db.bankAccountLink.update({ where: { id: link.id }, data: { lastSyncedAt: new Date() } });
      } catch (err) {
        signal.throwIfAborted();
        out.errors.push(`${account.name}: ${err instanceof ValidationError ? clean(err.message) : "sync failed"}`);
      }
    }
    signal.throwIfAborted();
    await db.bankConnection.update({ where: { id: conn.id }, data: { lastSyncedAt: new Date(), lastErrors: out.errors } });
  } catch (err) {
    signal.throwIfAborted();
    const msg = err instanceof ValidationError || err instanceof SimplefinUnavailable
      ? err.message : "Bank sync failed";
    await db.bankConnection.updateMany({ where: { id: conn.id }, data: { lastErrors: [msg] } });
    if (!(err instanceof ValidationError)) throw new Error(msg);
    out.errors.push(msg);
  }
  return out;
}

/**
 * Store the account's positions, if the bank reports any. One row per sync; an unchanged repeat
 * of the previous snapshot only moves its timestamp, so idle hours don't pile up rows.
 */
async function saveHoldings(budgetId: string, accountId: string, linkId: string, bank: SfinAccount) {
  const raw = (bank as SfinAccount & { holdings?: SfinHolding[] }).holdings;
  if (!raw || raw.length === 0) return;
  const holdings = parseHoldings(raw);
  const takenAt = new Date((bank["balance-date"] || Date.now() / 1000) * 1000);
  const date = toDateOnly(epochToDate(takenAt.getTime() / 1000, TIME_ZONE));
  const value = holdingsValue(holdings);
  const last = await db.holdingSnapshot.findFirst({ where: { accountId }, orderBy: { takenAt: "desc" } });
  if (last && last.date.getTime() === date.getTime() && sameHoldings(last.holdings as Holding[], holdings)) {
    await db.holdingSnapshot.update({ where: { id: last.id }, data: { takenAt } });
    return;
  }
  await db.holdingSnapshot.create({ data: { budgetId, accountId, linkId, takenAt, date, value, holdings } });
}

/** Make a tracking account's balance match the bank's with one cleared adjustment row. */
async function followBalance(ctx: Ctx, budgetId: string, account: { id: string; name: string; onBudget: boolean }, bankBalance: number, balanceDate: number, undoable: boolean) {
  if (account.onBudget) return 0;
  const accounts = await listAccounts(ctx, budgetId);
  const pine = accounts.find((a) => a.id === account.id);
  if (!pine) return 0;
  const diff = bankBalance - pine.balance;
  if (diff === 0) return 0;
  const write = <T>(fn: Parameters<typeof record<T>>[3]) =>
    undoable ? record(ctx, budgetId, `Balance update ${account.name}`, fn) : writeUntracked(budgetId, fn);
  await write(async (tx, r) => {
    let payee = await tx.payee.findFirst({ where: { budgetId, name: "Balance Update", transferAccountId: null, deletedAt: null } });
    if (!payee) payee = await tx.payee.create({ data: { id: await r.newId("payee"), budgetId, name: "Balance Update" } });
    await tx.transaction.create({
      data: {
        id: await r.newId("transaction"),
        budgetId,
        accountId: account.id,
        date: toDateOnly(epochToDate(balanceDate, TIME_ZONE)),
        amount: diff,
        payeeId: payee.id,
        memo: "Balance from bank sync",
        cleared: "CLEARED",
        approved: true,
        createdById: ctx.userId,
      },
    });
  });
  return 1;
}
