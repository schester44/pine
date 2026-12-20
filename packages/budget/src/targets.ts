import { addMonths, type Month } from "./months";

export type TargetCadence = "WEEKLY" | "MONTHLY" | "YEARLY" | "CUSTOM" | "DEBT";
export type TargetBehavior = "SET_ASIDE" | "REFILL";

export type TargetSpec = {
  cadence: TargetCadence;
  behavior: TargetBehavior;
  amount: number; // cents; per week for WEEKLY, per payment for DEBT
  dayOfWeek?: number | null; // 0 = Sunday
  dayOfMonth?: number | null; // null = last day
  dueDate?: string | null; // YYYY-MM-DD (YEARLY / CUSTOM)
  every?: number | null; // CUSTOM
  unit?: "MONTH" | "YEAR" | null; // CUSTOM
  repeats?: boolean; // CUSTOM
};

export type TargetInput = {
  /** What's already assigned this month. */
  assigned: number;
  /** Positive balance carried in from last month. */
  carryover: number;
  /** Available at month end (after this month's activity). */
  available: number;
  /** This month's activity (negative = spending). */
  activity: number;
};

export type TargetStatus = {
  /** Total to assign this month to meet the target. */
  needed: number;
  /** needed - assigned, floored at 0. */
  remaining: number;
  /** 0..1 progress toward `needed` this month. */
  progress: number;
  state: "met" | "underfunded" | "overspent" | "none";
  /** Short label for the row ("Funded", "$40.00 more needed"). */
  label: string;
  /** Sentence for the inspector. */
  summary: string;
};

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function daysInMonth(month: Month): number {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Number of times `dayOfWeek` occurs in `month`. */
export function weekdayCount(month: Month, dayOfWeek: number): number {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const days = daysInMonth(month);
  let count = 0;
  for (let d = 0; d < days; d++) if ((first + d) % 7 === dayOfWeek) count++;
  return count;
}

const monthsBetween = (from: Month, to: Month) => {
  const [fy, fm] = from.split("-").map(Number) as [number, number];
  const [ty, tm] = to.split("-").map(Number) as [number, number];
  return (ty - fy) * 12 + (tm - fm);
};

/** Next due month at or after `month` for a date-based target, or null if it's in the past and doesn't repeat. */
function nextDueMonth(spec: TargetSpec, month: Month): Month | null {
  if (!spec.dueDate) return null;
  let due = spec.dueDate.slice(0, 7);
  const stepMonths =
    spec.cadence === "YEARLY" ? 12 : spec.cadence === "CUSTOM" ? (spec.every ?? 1) * (spec.unit === "YEAR" ? 12 : 1) : 0;
  const repeats = spec.cadence === "YEARLY" || (spec.cadence === "CUSTOM" && spec.repeats !== false);
  if (due >= month) return due;
  if (!repeats || stepMonths <= 0) return null;
  while (due < month) due = addMonths(due, stepMonths);
  return due;
}

/**
 * How much needs to be assigned in `month` to stay on track.
 *  - WEEKLY / MONTHLY / DEBT: the period amount (weekly × occurrences).
 *  - YEARLY / CUSTOM: spread what's still missing evenly over the months until the due date.
 *  - REFILL: only top up what's missing from the balance carried in.
 */
export function targetNeeded(spec: TargetSpec, month: Month, input: TargetInput): number {
  switch (spec.cadence) {
    case "WEEKLY": {
      const total = spec.amount * weekdayCount(month, spec.dayOfWeek ?? 6);
      return spec.behavior === "REFILL" ? Math.max(0, total - input.carryover) : total;
    }
    case "MONTHLY":
    case "DEBT":
      return spec.behavior === "REFILL" ? Math.max(0, spec.amount - input.carryover) : spec.amount;
    case "YEARLY":
    case "CUSTOM": {
      const due = nextDueMonth(spec, month);
      if (!due) return 0;
      const monthsLeft = monthsBetween(month, due) + 1; // include this month
      const missing = Math.max(0, spec.amount - input.carryover);
      return Math.ceil(missing / monthsLeft);
    }
  }
}

export function evaluateTarget(spec: TargetSpec | null, month: Month, input: TargetInput, fmt: (c: number) => string): TargetStatus {
  if (!spec) {
    return { needed: 0, remaining: 0, progress: 0, state: "none", label: "", summary: "" };
  }
  const needed = targetNeeded(spec, month, input);
  const remaining = Math.max(0, needed - input.assigned);
  const progress = needed <= 0 ? 1 : Math.min(1, Math.max(0, input.assigned / needed));
  const state: TargetStatus["state"] = input.available < 0 ? "overspent" : remaining > 0 ? "underfunded" : "met";
  const label = state === "overspent" ? "Overspent" : remaining > 0 ? `${fmt(remaining)} more needed` : needed > 0 ? "Funded" : "On track";
  return { needed, remaining, progress, state, label, summary: describeTarget(spec, fmt) };
}

export function describeTarget(spec: TargetSpec, fmt: (c: number) => string): string {
  const verb = spec.behavior === "REFILL" ? "Refill up to" : "Set aside";
  switch (spec.cadence) {
    case "WEEKLY":
      return `${verb} ${fmt(spec.amount)} every ${DAY_NAMES[spec.dayOfWeek ?? 6]}`;
    case "MONTHLY": {
      const by = spec.dayOfMonth ? `the ${ordinal(spec.dayOfMonth)}` : "the end of the month";
      return `${verb} ${fmt(spec.amount)} each month, by ${by}`;
    }
    case "YEARLY":
      return `Have ${fmt(spec.amount)} by ${formatDue(spec.dueDate)} each year`;
    case "CUSTOM": {
      if (spec.repeats === false) return `Have ${fmt(spec.amount)} by ${formatDue(spec.dueDate)}`;
      const n = spec.every ?? 1;
      const unit = spec.unit === "YEAR" ? "year" : "month";
      return `Have ${fmt(spec.amount)} every ${n === 1 ? unit : `${n} ${unit}s`}, next by ${formatDue(spec.dueDate)}`;
    }
    case "DEBT":
      return `Pay ${fmt(spec.amount)} each month`;
  }
}

export function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] ?? s[v] ?? s[0]!);
}

function formatDue(date?: string | null): string {
  if (!date) return "—";
  const d = new Date(`${date}T00:00:00Z`);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

// ─── Debt ───────────────────────────────────────────────────────────────────

export type DebtProjection = {
  months: number; // payments until paid off; Infinity if the payment doesn't cover interest
  totalInterest: number;
  totalPaid: number;
  payoffMonth: Month | null;
};

/**
 * Amortize `balance` (cents owed, positive) at `aprBps` with a fixed monthly `payment`.
 * Interest accrues monthly on the remaining balance.
 */
export function projectDebt(balance: number, aprBps: number, payment: number, start: Month): DebtProjection {
  if (balance <= 0) return { months: 0, totalInterest: 0, totalPaid: 0, payoffMonth: start };
  const rate = aprBps / 10000 / 12;
  if (payment <= balance * rate || payment <= 0) {
    return { months: Infinity, totalInterest: Infinity, totalPaid: Infinity, payoffMonth: null };
  }
  let remaining = balance;
  let interest = 0;
  let months = 0;
  while (remaining > 0 && months < 1200) {
    const i = Math.round(remaining * rate);
    interest += i;
    remaining = remaining + i - payment;
    months++;
  }
  const totalPaid = balance + interest;
  return { months, totalInterest: interest, totalPaid, payoffMonth: addMonths(start, months - 1) };
}

/** Monthly payment that pays off `balance` in `months` payments. */
export function paymentForPayoff(balance: number, aprBps: number, months: number): number {
  if (months <= 0 || balance <= 0) return balance;
  const r = aprBps / 10000 / 12;
  if (r === 0) return Math.ceil(balance / months);
  return Math.ceil((balance * r) / (1 - Math.pow(1 + r, -months)));
}

export function formatDuration(months: number): string {
  if (!Number.isFinite(months)) return "Never";
  const y = Math.floor(months / 12);
  const m = months % 12;
  const parts = [];
  if (y) parts.push(`${y} yr`);
  if (m || !y) parts.push(`${m} mo${m === 1 ? "" : "s"}`);
  return parts.join(", ");
}
