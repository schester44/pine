// SimpleFIN (https://www.simplefin.org/protocol.html): turning an /accounts response into
// IntakeRows. HTTP calls live in packages/budget-server/src/simplefin.ts.

import type { IntakeRow } from "./matching";

export type SfinTransaction = {
  id: string;
  posted: number; // unix seconds; 0 while pending
  amount: string; // decimal string, positive = money in
  description: string;
  transacted_at?: number;
  pending?: boolean;
  /** Bridge extras: a cleaned merchant name, and (often) the raw bank text. */
  payee?: string;
  memo?: string;
  extra?: Record<string, unknown>;
};

export type SfinAccount = {
  id: string;
  name: string;
  conn_id?: string;
  currency: string;
  balance: string;
  "available-balance"?: string;
  "balance-date": number;
  transactions?: SfinTransaction[];
  org?: { name?: string; domain?: string };
  extra?: Record<string, unknown>;
};

export type SfinError = { code: string; msg: string; conn_id?: string; account_id?: string };

export type SfinAccountSet = {
  errlist?: SfinError[];
  errors?: string[];
  connections?: Array<{ conn_id: string; name: string; org_id?: string; org_url?: string }>;
  accounts: SfinAccount[];
};

/** "-33293.43" → -3329343. Rounds half away from zero; throws on garbage. */
export function decimalToCents(s: string): number {
  const t = String(s).trim();
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(t)) throw new Error(`Bad amount: ${s}`);
  const neg = t.startsWith("-");
  const [whole = "0", frac = ""] = t.replace(/^[+-]/, "").split(".");
  const cents = Number(whole) * 100 + Number((frac + "000").slice(0, 2)) + (Number(frac[2] ?? 0) >= 5 ? 1 : 0);
  return neg ? -cents : cents;
}

/** Unix seconds → YYYY-MM-DD in the given IANA time zone (bank dates are local days). */
export function epochToDate(seconds: number, timeZone = "America/New_York"): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(seconds * 1000),
  );
  return parts; // en-CA formats as YYYY-MM-DD
}

/** Human-readable messages from an account set (v2 errlist, falling back to v1 errors). */
export function sfinErrors(set: Pick<SfinAccountSet, "errlist" | "errors">): string[] {
  if (set.errlist?.length) return set.errlist.map((e) => e.msg);
  return set.errors ?? [];
}

/**
 * Rows for one account. Pending transactions are skipped (they change id/amount when they post,
 * and would leave duplicates); rows dated before `syncFrom` are skipped (history already in Pine).
 * `flip` negates amounts for banks that report card purchases as positive.
 */
export function sfinRows(
  account: Pick<SfinAccount, "transactions">,
  opts: { syncFrom: string; flip?: boolean; timeZone?: string },
): IntakeRow[] {
  const rows: IntakeRow[] = [];
  for (const t of account.transactions ?? []) {
    if (t.pending || !t.posted) continue;
    // The day it happened reads better than the day it posted, when the bank gives it.
    const date = epochToDate(t.transacted_at || t.posted, opts.timeZone);
    if (date < opts.syncFrom) continue;
    const amount = decimalToCents(t.amount) * (opts.flip ? -1 : 1);
    if (amount === 0) continue;
    const description = (t.description || t.payee || "").trim() || "(no description)";
    rows.push({
      date,
      amount,
      description: description.slice(0, 500),
      payeeHint: t.payee?.trim() || null,
      cleared: true,
      sourceId: t.id,
    });
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Whether this bank reports card purchases as positive amounts. A card account's purchases
 * should be negative in Pine; if most recent non-zero amounts are positive, the bank flipped them.
 */
export function looksFlipped(account: Pick<SfinAccount, "transactions">): boolean {
  const amounts = (account.transactions ?? []).map((t) => decimalToCents(t.amount)).filter((a) => a !== 0);
  if (amounts.length < 3) return false;
  return amounts.filter((a) => a > 0).length / amounts.length > 0.7;
}
