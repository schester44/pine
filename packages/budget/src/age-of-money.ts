// Age of Money, computed the way YNAB describes it:
// - Every cash inflow is a "bucket" (income, refunds, starting balances, transfers in from
//   tracking accounts).
// - Every cash outflow (spending from a cash account, payments to a credit card, transfers out to
//   a tracking account) takes money from the oldest buckets first (FIFO). Its age is the
//   dollar-weighted average of how many days the money sat in those buckets.
// - Age of Money on a day = the plain average of the ages of the last 10 outflows up to that day.
// Transfers between on-budget cash accounts move money and are ignored. Card purchases are not
// outflows: the cash is spent when the card is paid.
// Replaying the real YNAB export reproduces YNAB's number (see ynab-regression.test.ts).

import { addMonths, monthOf, type Month } from "./months";

export interface AomAccount {
  id: string;
  onBudget: boolean;
  isCredit: boolean;
}

export interface AomLine {
  /** Lines of one transaction (split parts) share an id and count as one outflow. */
  txnId: string;
  accountId: string;
  date: string; // YYYY-MM-DD
  amount: number; // cents, negative = outflow
  transferAccountId: string | null;
}

export interface AomOutflow {
  date: string;
  amount: number; // cents, positive
  age: number; // days, dollar-weighted; 0 for any part not covered by earlier income
}

export interface AomPoint {
  month: Month;
  /** Age of Money at the end of the month (or today, for the current month); null if fewer than 10 outflows. */
  days: number | null;
}

export const AOM_WINDOW = 10;

const DAY = 86_400_000;
const dayNum = (date: string) => Date.parse(`${date}T00:00:00Z`) / DAY;

/** Ages of every cash outflow, in date order. */
export function outflowAges(accounts: AomAccount[], lines: AomLine[]): AomOutflow[] {
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const isCash = (id: string | null) => {
    const a = id ? byId.get(id) : undefined;
    return !!a && a.onBudget && !a.isCredit;
  };
  const isOnBudget = (id: string | null) => !!id && !!byId.get(id)?.onBudget;

  const inflows: Array<{ date: string; amount: number }> = [];
  const outByTxn = new Map<string, { date: string; amount: number }>();
  const addOut = (l: AomLine, amount: number) => {
    const o = outByTxn.get(l.txnId);
    if (o) o.amount += amount;
    else outByTxn.set(l.txnId, { date: l.date, amount });
  };

  for (const l of lines) {
    if (l.amount === 0) continue;
    const account = byId.get(l.accountId);
    if (!account?.onBudget) continue;
    if (!account.isCredit) {
      // Cash ↔ on-budget account (cash or card) is moving money; the card side counts the payment.
      if (isOnBudget(l.transferAccountId)) continue;
      if (l.amount > 0) inflows.push({ date: l.date, amount: l.amount });
      else addOut(l, -l.amount);
    } else if (l.amount > 0 && isCash(l.transferAccountId)) {
      // A credit card payment from a cash account is when the money is spent.
      addOut(l, l.amount);
    }
  }

  inflows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const outflows = [...outByTxn.values()]
    .filter((o) => o.amount > 0)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : b.amount - a.amount));

  const result: AomOutflow[] = [];
  let bi = 0;
  let used = 0; // spent from inflows[bi]
  for (const o of outflows) {
    let left = o.amount;
    let weighted = 0;
    const spentOn = dayNum(o.date);
    // Only income received on or before the spending date can fund it.
    while (left > 0 && bi < inflows.length && inflows[bi]!.date <= o.date) {
      const b = inflows[bi]!;
      const take = Math.min(left, b.amount - used);
      weighted += take * (spentOn - dayNum(b.date));
      left -= take;
      used += take;
      if (used >= b.amount) (bi += 1), (used = 0);
    }
    result.push({ date: o.date, amount: o.amount, age: weighted / o.amount });
  }
  return result;
}

/** Age of Money (unrounded days) after the outflows dated up to `date`; null if fewer than 10. */
export function ageOfMoneyAt(ages: AomOutflow[], date: string): number | null {
  let end = 0;
  while (end < ages.length && ages[end]!.date <= date) end++;
  if (end < AOM_WINDOW) return null;
  let sum = 0;
  for (let i = end - AOM_WINDOW; i < end; i++) sum += ages[i]!.age;
  return sum / AOM_WINDOW;
}

/** One point per month from `from` to the month of `today`, valued at month end (or `today`). */
export function ageOfMoneyByMonth(ages: AomOutflow[], from: Month, today: string): AomPoint[] {
  const points: AomPoint[] = [];
  const last = monthOf(today);
  for (let m = from; m <= last; m = addMonths(m, 1)) {
    const end = m === last ? today : lastDay(m);
    const v = ageOfMoneyAt(ages, end);
    points.push({ month: m, days: v === null ? null : Math.round(v) });
  }
  return points;
}

function lastDay(month: Month): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}
