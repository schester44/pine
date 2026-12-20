import { db } from "@pine/db";
import { decimalToCents, epochToDate, sfinErrors, type SfinAccount, type SfinAccountSet } from "@pine/budget";
import { toDateOnly } from "./budget-service";
import { ValidationError } from "./errors";

/** SimpleFIN Bridge warns above 45 days per request (and may cap it). */
const MAX_DAYS = 44;
export const DAY = 86_400_000;
export const TIME_ZONE = process.env.PINE_TIME_ZONE ?? "America/New_York";

export const LIABILITY = new Set(["CREDIT_CARD", "LINE_OF_CREDIT", "MORTGAGE", "AUTO_LOAN", "STUDENT_LOAN", "PERSONAL_LOAN", "OTHER_LOAN", "OTHER_LIABILITY"]);

// ─── HTTP ───────────────────────────────────────────────────────────────────

function httpsUrl(raw: string, what: string) {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new ValidationError(`That doesn't look like a SimpleFIN ${what}`);
  }
  if (url.protocol !== "https:") throw new ValidationError(`SimpleFIN ${what} must be https`);
  return url;
}

/** Strip the protocol's control characters and markup before showing provider text. */
export const clean = (s: unknown) => String(s ?? "").replace(/[<>\u0000-\u001f]/g, "").slice(0, 300);

export async function claim(token: string): Promise<string> {
  let decoded: string;
  try {
    decoded = Buffer.from(token.trim(), "base64").toString("utf8");
  } catch {
    throw new ValidationError("That doesn't look like a SimpleFIN setup token");
  }
  const url = httpsUrl(decoded, "setup token");
  const res = await fetch(url, { method: "POST", signal: AbortSignal.timeout(30_000) });
  if (res.status === 403) {
    throw new ValidationError(
      "SimpleFIN rejected this token: it was already used or doesn't exist. If you didn't use it yourself, disable it in SimpleFIN Bridge, then create a new one.",
    );
  }
  if (!res.ok) throw new ValidationError(`SimpleFIN claim failed (${res.status})`);
  const access = (await res.text()).trim();
  httpsUrl(access, "access URL");
  return access;
}

export class SimplefinUnavailable extends Error {}

export async function fetchAccounts(accessUrl: string, opts: { startDate?: Date; endDate?: Date; signal?: AbortSignal } = {}): Promise<SfinAccountSet> {
  const url = httpsUrl(accessUrl, "access URL");
  const auth = Buffer.from(`${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`).toString("base64");
  url.username = "";
  url.password = "";
  url.pathname = `${url.pathname.replace(/\/$/, "")}/accounts`;
  url.searchParams.set("version", "2");
  if (opts.startDate) url.searchParams.set("start-date", String(Math.floor(opts.startDate.getTime() / 1000)));
  if (opts.endDate) url.searchParams.set("end-date", String(Math.floor(opts.endDate.getTime() / 1000)));
  const timeout = AbortSignal.timeout(120_000);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  const res = await fetch(url, { headers: { Authorization: `Basic ${auth}` }, signal }).catch(() => {
    opts.signal?.throwIfAborted();
    throw new SimplefinUnavailable("Could not reach SimpleFIN");
  });
  if (res.status === 403) throw new ValidationError("SimpleFIN access was revoked or the credentials are wrong. Remove this connection and connect again.");
  if (res.status === 402) throw new ValidationError("SimpleFIN says payment is required. Check your SimpleFIN Bridge subscription.");
  if (res.status === 429 || res.status >= 500) throw new SimplefinUnavailable(`SimpleFIN request failed (${res.status})`);
  if (!res.ok) throw new ValidationError(`SimpleFIN request failed (${res.status})`);
  const set = await res.json().catch(() => null) as SfinAccountSet | null;
  opts.signal?.throwIfAborted();
  if (!set || !Array.isArray(set.accounts)) throw new SimplefinUnavailable("SimpleFIN returned an invalid account response");
  return set;
}

/**
 * Fetch [start, now] in windows of MAX_DAYS (the Bridge's recommended range) and merge them:
 * balances from the newest window, transactions from all of them.
 */
export async function fetchRange(accessUrl: string, start: Date, signal: AbortSignal): Promise<SfinAccountSet> {
  const now = Date.now();
  let set: SfinAccountSet | null = null;
  const txns = new Map<string, NonNullable<SfinAccount["transactions"]>>();
  const errors = new Set<string>();
  for (let to = now; to > start.getTime(); to -= MAX_DAYS * DAY) {
    const from = Math.max(start.getTime(), to - MAX_DAYS * DAY);
    const part = await fetchAccounts(accessUrl, { signal, startDate: new Date(from), endDate: to === now ? undefined : new Date(to) });
    set ??= part;
    for (const e of sfinErrors(part)) errors.add(e);
    for (const a of part.accounts) txns.set(a.id, [...(txns.get(a.id) ?? []), ...(a.transactions ?? [])]);
  }
  set ??= await fetchAccounts(accessUrl, { signal, startDate: start });
  const unique = (list: NonNullable<SfinAccount["transactions"]>) => [...new Map(list.map((t) => [t.id, t])).values()];
  return {
    ...set,
    errlist: [...errors].map((msg) => ({ code: "gen.", msg })),
    accounts: set.accounts.map((a) => ({ ...a, transactions: unique(txns.get(a.id) ?? a.transactions ?? []) })),
  };
}

const institutionOf = (set: SfinAccountSet, a: SfinAccount) =>
  clean(set.connections?.find((c) => c.conn_id === a.conn_id)?.name ?? a.org?.name ?? a.org?.domain ?? "") || null;

const recentOf = (a: SfinAccount) =>
  [...(a.transactions ?? [])]
    .filter((t) => !t.pending && t.posted)
    .sort((x, y) => y.posted - x.posted)
    .slice(0, 5)
    .map((t) => ({ date: epochToDate(t.transacted_at || t.posted, TIME_ZONE), amount: decimalToCents(t.amount), description: clean(t.description) }));

/**
 * Record the accounts a connection reports (new ones appear unlinked). An account whose data can't
 * be read is skipped and reported, so it doesn't fail the others. Returns those messages.
 */
export async function upsertLinks(connectionId: string, set: SfinAccountSet): Promise<string[]> {
  const problems: string[] = [];
  for (const a of set.accounts) {
    if (!a || typeof a.id !== "string" || !a.id) continue;
    const name = clean(a.name).slice(0, 255) || a.id;
    let data;
    try {
      const balanceDate = new Date(Number(a["balance-date"]) * 1000);
      if (Number.isNaN(balanceDate.getTime())) throw new Error("Bad balance date");
      data = {
        institution: institutionOf(set, a),
        name,
        currency: clean(a.currency).slice(0, 255) || "USD",
        balance: decimalToCents(a.balance),
        balanceDate,
        ...(a.transactions?.length ? { recent: recentOf(a) } : {}),
      };
    } catch {
      problems.push(`${name}: SimpleFIN sent a balance or transaction Pine can't read`);
      continue;
    }
    await db.bankAccountLink.upsert({
      where: { connectionId_externalId: { connectionId, externalId: a.id } },
      create: { connectionId, externalId: a.id, syncFrom: toDateOnly(epochToDate(Date.now() / 1000, TIME_ZONE)), ...data },
      update: data,
    });
  }
  return problems;
}

/** Banks disagree on the sign of debt; Pine stores it negative. */
export function normalizeBalance(bank: number, type: string) {
  return LIABILITY.has(type) ? -Math.abs(bank) : bank;
}
