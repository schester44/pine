// Net Worth, like YNAB's report: every account's balance at the end of each month. An account
// with a positive balance that month counts as an asset, a negative one as a debt (so a card
// with a credit balance is an asset, an overdrawn checking account a debt).

import { addMonths, monthOf, type Month } from "./months";

export interface NetWorthEntry {
  accountId: string;
  date: string; // YYYY-MM-DD
  amount: number; // cents
}

/** End-of-month balance of every account, for each month from `from` to `to`. */
export function monthEndBalances(
  accountIds: string[],
  entries: NetWorthEntry[],
  from: Month,
  to: Month,
): Array<{ month: Month; balances: Record<string, number> }> {
  const byMonth = new Map<Month, NetWorthEntry[]>();
  const running: Record<string, number> = Object.fromEntries(accountIds.map((id) => [id, 0]));
  for (const e of entries) {
    if (!(e.accountId in running)) continue;
    const m = monthOf(e.date);
    if (m < from) running[e.accountId]! += e.amount; // history before the range is the opening balance
    else if (m <= to) {
      const list = byMonth.get(m) ?? [];
      list.push(e);
      byMonth.set(m, list);
    }
  }
  const out: Array<{ month: Month; balances: Record<string, number> }> = [];
  for (let m = from; m <= to; m = addMonths(m, 1)) {
    for (const e of byMonth.get(m) ?? []) running[e.accountId]! += e.amount;
    out.push({ month: m, balances: { ...running } });
  }
  return out;
}

export interface NetWorthPoint {
  month: Month;
  assets: number;
  debts: number; // negative or 0
  netWorth: number;
}

/** Assets / debts / net worth per month, over the selected accounts. */
export function summarizeNetWorth(
  months: Array<{ month: Month; balances: Record<string, number> }>,
  include: (accountId: string) => boolean,
): NetWorthPoint[] {
  return months.map(({ month, balances }) => {
    let assets = 0;
    let debts = 0;
    for (const [id, b] of Object.entries(balances)) {
      if (!include(id)) continue;
      if (b > 0) assets += b;
      else debts += b;
    }
    return { month, assets, debts, netWorth: assets + debts };
  });
}

const DAY = 86_400_000;
const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);

/**
 * Every account's balance at the end of each day from `from` to `to` (YYYY-MM-DD). Entries before
 * `from` are the opening balance; entries after `to` (future-dated) count on `to`, so the last
 * day matches the account balances shown elsewhere.
 */
export function dailyBalances(
  accountIds: string[],
  entries: NetWorthEntry[],
  from: string,
  to: string,
): { dates: string[]; balances: Record<string, number[]> } {
  const start = Date.parse(`${from}T00:00:00Z`);
  const days = Math.max(0, Math.round((Date.parse(`${to}T00:00:00Z`) - start) / DAY)) + 1;
  const dates = Array.from({ length: days }, (_, i) => isoDay(start + i * DAY));
  const delta: Record<string, number[]> = Object.fromEntries(accountIds.map((id) => [id, new Array<number>(days).fill(0)]));
  for (const e of entries) {
    const d = delta[e.accountId];
    if (!d) continue;
    const i = e.date < from ? 0 : e.date > to ? days - 1 : Math.round((Date.parse(`${e.date}T00:00:00Z`) - start) / DAY);
    d[i]! += e.amount;
  }
  for (const d of Object.values(delta)) for (let i = 1; i < d.length; i++) d[i]! += d[i - 1]!;
  return { dates, balances: delta };
}
