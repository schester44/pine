// Spending reports (Spending Trends, later Spending Breakdown). Input is spending per
// month × account × category (positive = spent, refunds negative), as the server returns it.

import { monthRange, type Month } from "./months";

export interface SpendingRow {
  month: Month;
  accountId: string;
  categoryId: string;
  spent: number; // cents
}

export interface SpendingMonth {
  month: Month;
  total: number;
  /** Spending per key (category or group, see `keyOf`). */
  byKey: Record<string, number>;
}

/** Totals per month in [from, to] (every month present, even with no spending). */
export function spendingByMonth(
  rows: SpendingRow[],
  from: Month,
  to: Month,
  include: (r: SpendingRow) => boolean,
  keyOf: (categoryId: string) => string = (id) => id,
): SpendingMonth[] {
  const out = new Map(monthRange(from, to).map((m) => [m, { month: m, total: 0, byKey: {} as Record<string, number> }]));
  for (const r of rows) {
    const m = out.get(r.month);
    if (!m || !include(r)) continue;
    m.total += r.spent;
    const k = keyOf(r.categoryId);
    m.byKey[k] = (m.byKey[k] ?? 0) + r.spent;
  }
  return [...out.values()];
}

/** Average over every month in the range, including months with no spending (YNAB does this). */
export function averageSpending(months: SpendingMonth[]): number {
  if (months.length === 0) return 0;
  return Math.round(months.reduce((s, m) => s + m.total, 0) / months.length);
}

// ─── Spending Breakdown ─────────────────────────────────────────────────────

export interface BreakdownRow extends SpendingRow {
  outflows?: number; // count of outflow lines
  largest?: number; // biggest single outflow, positive cents
  largestPayee?: string | null;
}

export interface BreakdownSlice {
  key: string;
  spent: number;
  /** Share of total spending, 0..1. */
  share: number;
  /** Category or group ids behind this slice ("Everything Else" has several). */
  members: string[];
}

export interface Breakdown {
  total: number;
  /** Every key with spending, largest first (the list next to the chart). */
  items: BreakdownSlice[];
  /** The donut: the biggest items, the rest folded into one "Everything Else" slice. */
  slices: BreakdownSlice[];
  averageMonthly: number;
  averageDaily: number;
  mostFrequent: { key: string; count: number } | null;
  largest: { amount: number; payee: string | null; key: string } | null;
}

export const EVERYTHING_ELSE = "__else";

/**
 * Spending per key (category or group via `keyOf`) over [from, to]. Keys with zero or net-refund
 * totals are left out of the list. The donut keeps slices of at least `minShare` (up to
 * `maxSlices`), like YNAB's chart; everything smaller becomes one slice.
 */
export function spendingBreakdown(
  rows: BreakdownRow[],
  from: Month,
  to: Month,
  include: (r: BreakdownRow) => boolean,
  keyOf: (categoryId: string) => string,
  opts: { minShare?: number; maxSlices?: number } = {},
): Breakdown {
  const minShare = opts.minShare ?? 0.025;
  const maxSlices = opts.maxSlices ?? 10; // YNAB shows the top 10, then "Everything Else"
  const byKey = new Map<string, { spent: number; members: Set<string> }>();
  const counts = new Map<string, number>();
  let largest: Breakdown["largest"] = null;

  for (const r of rows) {
    if (r.month < from || r.month > to || !include(r)) continue;
    const k = keyOf(r.categoryId);
    const e = byKey.get(k) ?? { spent: 0, members: new Set<string>() };
    e.spent += r.spent;
    e.members.add(r.categoryId);
    byKey.set(k, e);
    counts.set(k, (counts.get(k) ?? 0) + (r.outflows ?? 0));
    if ((r.largest ?? 0) > (largest?.amount ?? 0)) largest = { amount: r.largest!, payee: r.largestPayee ?? null, key: k };
  }

  const total = [...byKey.values()].reduce((s, e) => s + e.spent, 0);
  const items: BreakdownSlice[] = [...byKey]
    .filter(([, e]) => e.spent > 0)
    .map(([key, e]) => ({ key, spent: e.spent, share: total > 0 ? e.spent / total : 0, members: [...e.members] }))
    .sort((a, b) => b.spent - a.spent);

  const big = items.filter((s, i) => i < maxSlices && s.share >= minShare);
  const rest = items.slice(big.length);
  const slices =
    rest.length > 1
      ? [
          ...big,
          {
            key: EVERYTHING_ELSE,
            spent: rest.reduce((s, x) => s + x.spent, 0),
            share: rest.reduce((s, x) => s + x.share, 0),
            members: rest.flatMap((x) => x.members),
          },
        ]
      : items.slice(0, big.length + rest.length);

  // Like YNAB: averages are over the whole range (every month, every day), even the current one.
  const months = monthRange(from, to).length;
  const [ty, tm] = to.split("-").map(Number) as [number, number];
  const days = Math.round((Date.UTC(ty, tm, 0) - Date.parse(`${from}-01T00:00:00Z`)) / 86_400_000) + 1;

  let mostFrequent: Breakdown["mostFrequent"] = null;
  for (const [key, count] of counts) if (count > (mostFrequent?.count ?? 0)) mostFrequent = { key, count };

  return {
    total,
    items,
    slices,
    averageMonthly: months > 0 ? Math.round(total / months) : 0,
    averageDaily: Math.round(total / days),
    mostFrequent,
    largest,
  };
}

// ─── Spending pace (Overview) ───────────────────────────────────────────────

export function daysInMonth(month: Month): number {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/**
 * Running spending total for each day of `month` (index 0 = day 1), from spending per date
 * ("YYYY-MM-DD" → cents, refunds negative). With `through` (a date in the month), days after it
 * are left out, so the current month stops at today.
 */
export function cumulativeByDay(daily: Record<string, number>, month: Month, through?: string): number[] {
  const last = through && through.startsWith(month) ? Number(through.slice(8, 10)) : daysInMonth(month);
  const out: number[] = [];
  let sum = 0;
  for (let d = 1; d <= last; d++) {
    sum += daily[`${month}-${String(d).padStart(2, "0")}`] ?? 0;
    out.push(sum);
  }
  return out;
}

/** Day-by-day average of several months' running totals. Shorter months hold their final total. */
export function averageCumulative(series: number[][], days: number): number[] {
  if (series.length === 0) return [];
  return Array.from({ length: days }, (_, i) =>
    Math.round(series.reduce((s, c) => s + (c[Math.min(i, c.length - 1)] ?? 0), 0) / series.length),
  );
}

/**
 * Projected running total for the rest of the month: today's total plus what the comparison
 * month (`other`, a running total) spent from the same day to its end. Index 0 is today, so the
 * projection starts where the actual line ends; the last value is the projected month total.
 * Empty when the month is over or there is nothing to compare with.
 */
export function projectMonth(current: number[], other: number[], days: number): number[] {
  const today = current.length;
  if (today === 0 || today >= days || other.length === 0) return [];
  const at = (d: number) => other[Math.min(d, other.length) - 1] ?? 0;
  const base = current[today - 1]!;
  return Array.from({ length: days - today + 1 }, (_, i) => base + at(today + i) - at(today));
}
