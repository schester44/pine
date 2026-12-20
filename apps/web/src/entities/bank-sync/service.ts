import { db } from "@pine/db";
import { epochToDate, looksFlipped, sfinErrors } from "@pine/budget";
import { getReadableBudget, getWritableBudget, type Ctx } from "@pine/budget-server/access";
import { listAccounts, toDateOnly, fromDateOnly } from "@pine/budget-server/budget-service";
import { claim, clean, DAY, fetchAccounts, LIABILITY, normalizeBalance, SimplefinUnavailable, TIME_ZONE, upsertLinks } from "@pine/budget-server/simplefin";
import { bankSyncQueue, bankSyncResult } from "@pine/queues";
import { NotFoundError, ValidationError } from "@/lib/errors";
import { encryptSecret } from "@/lib/secrets";

export async function connectSimplefin(ctx: Ctx, budgetId: string, token: string) {
  await getWritableBudget(ctx, budgetId);
  // A setup token works once. Check everything that can fail locally before claiming it, and
  // save the access URL before the first fetch, so a failure after the claim doesn't lose it.
  encryptSecret(Buffer.alloc(1));
  const access = await claim(token);
  const enc = encryptSecret(Buffer.from(access, "utf8"));
  const conn = await db.bankConnection.create({
    data: { budgetId, provider: "simplefin", secretCt: enc.ct, secretNonce: enc.nonce },
  });
  try {
    const set = await fetchAccounts(access, { startDate: new Date(Date.now() - 30 * DAY) });
    const problems = await upsertLinks(conn.id, set);
    await db.bankConnection.update({
      where: { id: conn.id },
      data: { lastAttemptAt: new Date(), lastErrors: [...sfinErrors(set).map(clean), ...problems] },
    });
    return { id: conn.id, accounts: set.accounts.length, warning: null };
  } catch (err) {
    // The connection is kept (lastAttemptAt stays empty, so the next scheduled sync retries it).
    const msg = err instanceof ValidationError || err instanceof SimplefinUnavailable ? err.message : "Could not load accounts from SimpleFIN";
    await db.bankConnection.update({ where: { id: conn.id }, data: { lastErrors: [msg] } });
    return { id: conn.id, accounts: 0, warning: `Connected, but the accounts couldn't be loaded yet: ${msg}` };
  }
}

async function getConnection(ctx: Ctx, id: string, write: boolean) {
  const c = await db.bankConnection.findUnique({ where: { id } });
  if (!c) throw new NotFoundError("Connection not found");
  await (write ? getWritableBudget : getReadableBudget)(ctx, c.budgetId);
  return c;
}

export async function removeConnection(ctx: Ctx, id: string) {
  await getConnection(ctx, id, true);
  // Links cascade; synced transactions stay (they're ordinary transactions now).
  await db.bankConnection.delete({ where: { id } });
}

/** Everything the Bank Sync page shows. */
export async function listConnections(ctx: Ctx, budgetId: string) {
  await getReadableBudget(ctx, budgetId);
  const [connections, accounts] = await Promise.all([
    db.bankConnection.findMany({
      where: { budgetId },
      orderBy: { createdAt: "asc" },
      include: { accounts: { orderBy: [{ institution: "asc" }, { name: "asc" }] } },
    }),
    listAccounts(ctx, budgetId),
  ]);
  const pine = new Map(accounts.map((a) => [a.id, a]));
  return connections.map((c) => ({
    id: c.id,
    provider: c.provider,
    lastSyncedAt: c.lastSyncedAt?.toISOString() ?? null,
    lastAttemptAt: c.lastAttemptAt?.toISOString() ?? null,
    errors: (c.lastErrors as string[] | null) ?? [],
    accounts: c.accounts.map((l) => {
      const a = l.accountId ? pine.get(l.accountId) : undefined;
      return {
        id: l.id,
        institution: l.institution,
        name: l.name,
        currency: l.currency,
        bankBalance: l.balance,
        balanceDate: l.balanceDate?.toISOString() ?? null,
        accountId: l.accountId,
        mode: l.mode as "transactions" | "balance",
        flipAmounts: l.flipAmounts,
        syncFrom: fromDateOnly(l.syncFrom),
        lastSyncedAt: l.lastSyncedAt?.toISOString() ?? null,
        recent: (l.recent as Array<{ date: string; amount: number; description: string }> | null) ?? [],
        // Bank balance in Pine's sign convention (debt negative), to compare with Pine's.
        expectedBalance: l.balance === null ? null : a ? normalizeBalance(l.balance, a.type) : l.balance,
        pineBalance: a?.balance ?? null,
        // Banks report posted transactions only, so this is the number to compare.
        pineCleared: a?.cleared ?? null,
        accountType: a?.type ?? null,
      };
    }),
  }));
}

/** Default sync start for an existing account: a week before its newest transaction, so the
 * overlap links to entries already there (same amount within ±5 days) instead of duplicating. */
async function defaultSyncFrom(accountId: string) {
  const last = await db.transaction.findFirst({ where: { accountId, deletedAt: null }, orderBy: { date: "desc" }, select: { date: true } });
  const today = toDateOnly(epochToDate(Date.now() / 1000, TIME_ZONE));
  return last ? new Date(Math.min(last.date.getTime() - 7 * DAY, today.getTime())) : today;
}

export async function updateLink(
  ctx: Ctx,
  linkId: string,
  input: { accountId?: string | null; mode?: "transactions" | "balance"; flipAmounts?: boolean; syncFrom?: string },
) {
  const link = await db.bankAccountLink.findUnique({ where: { id: linkId }, include: { connection: true } });
  if (!link) throw new NotFoundError("Bank account not found");
  const budgetId = link.connection.budgetId;
  await getWritableBudget(ctx, budgetId);
  const data: Record<string, unknown> = {};
  const accountId = input.accountId === undefined ? link.accountId : input.accountId;
  let account = null as null | { id: string; type: string; onBudget: boolean };
  if (accountId) {
    account = await db.budgetAccount.findFirst({ where: { id: accountId, budgetId, deletedAt: null }, select: { id: true, type: true, onBudget: true } });
    if (!account) throw new ValidationError("Unknown account");
    const taken = await db.bankAccountLink.findFirst({ where: { accountId, NOT: { id: linkId } } });
    if (taken) throw new ValidationError("That account is already linked to another bank account");
  }
  if (input.accountId !== undefined && input.accountId !== link.accountId) {
    data.accountId = input.accountId;
    if (account) {
      // Sensible defaults for a fresh link.
      const tracking = !account.onBudget;
      data.mode = input.mode ?? (tracking ? "balance" : "transactions");
      data.syncFrom = input.syncFrom ? toDateOnly(input.syncFrom) : await defaultSyncFrom(account.id);
      const recent = (link.recent as Array<{ amount: number }> | null) ?? [];
      data.flipAmounts =
        input.flipAmounts ??
        (LIABILITY.has(account.type) && looksFlipped({ transactions: recent.map((r, i) => ({ id: String(i), posted: 1, amount: String(r.amount / 100), description: "" })) }));
    }
  }
  if (input.mode !== undefined) data.mode = input.mode;
  if (input.flipAmounts !== undefined) data.flipAmounts = input.flipAmounts;
  if (input.syncFrom !== undefined) data.syncFrom = toDateOnly(input.syncFrom);
  const mode = (data.mode as string | undefined) ?? link.mode;
  if (account?.onBudget && mode === "balance") throw new ValidationError("Budget accounts sync transactions; balance-only is for tracking accounts");
  await db.bankAccountLink.update({ where: { id: linkId }, data });
}

export async function requestSync(ctx: Ctx, connectionId: string) {
  await getConnection(ctx, connectionId, true);
  const jobId = await bankSyncQueue.send({ connectionId, manual: true }, { singletonKey: connectionId, priority: 1 });
  return { jobId };
}

export async function getSyncStatus(ctx: Ctx, connectionId: string, jobId: string) {
  await getConnection(ctx, connectionId, true);
  const job = await bankSyncQueue.findJob(jobId);
  if (!job || job.data.connectionId !== connectionId) throw new NotFoundError("Sync job not found");
  if (job.state === "completed") return { state: "completed" as const, result: bankSyncResult.parse(job.output) };
  if (job.state === "failed" || job.state === "cancelled") return { state: "failed" as const };
  return { state: job.state };
}
