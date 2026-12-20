import { addMonths, monthRange, type Month } from "./months";

// Loan math. Amounts are cents; a loan balance is negative (money owed).
//
// Model (matches YNAB's loan accounts):
//  - On the 1st of each month, interest = round(owed × APR / 12) is added to what's owed, using the
//    terms in effect that month and the balance at the end of the previous month.
//  - Each payment first covers escrow (taxes/insurance held by the lender), which doesn't reduce
//    the balance; the rest reduces principal.

export type LoanTerm = {
  effectiveMonth: Month;
  /** Percent × 1000: 2.875% = 2875. */
  interestRate: number;
  escrow: number;
  minimumPayment: number;
};

export type LoanActivity = { date: string; amount: number }; // positive = payment toward the loan

export type Accrual = { date: string; kind: "INTEREST" | "ESCROW"; amount: number };

export function termsFor(terms: LoanTerm[], month: Month): LoanTerm | null {
  let found: LoanTerm | null = null;
  for (const t of terms) if (t.effectiveMonth <= month && (!found || t.effectiveMonth > found.effectiveMonth)) found = t;
  return found;
}

/**
 * Interest and escrow for a loan from its first activity through `through`, computed on read.
 * `activity` is every real row on the account (starting balance, payments, adjustments).
 */
export function buildAccruals(activity: LoanActivity[], terms: LoanTerm[], through: Month): Accrual[] {
  if (activity.length === 0 || terms.length === 0) return [];
  const sorted = [...activity].sort((a, b) => a.date.localeCompare(b.date));
  const start = sorted[0]!.date.slice(0, 7);
  const out: Accrual[] = [];
  let balance = 0;
  let i = 0;
  for (const month of monthRange(start, through)) {
    const t = termsFor(terms, month);
    // Interest on the 1st, on what was owed at the end of last month.
    if (t && t.interestRate > 0 && balance < 0) {
      const interest = Math.round((-balance * t.interestRate) / 100000 / 12);
      if (interest > 0) {
        out.push({ date: `${month}-01`, kind: "INTEREST", amount: -interest });
        balance -= interest;
      }
    }
    while (i < sorted.length && sorted[i]!.date.slice(0, 7) === month) {
      const a = sorted[i]!;
      balance += a.amount;
      // Escrow comes out of payments (not the opening balance or other adjustments into debt).
      if (t && t.escrow > 0 && a.amount > 0 && i > 0) {
        const escrow = Math.min(t.escrow, a.amount);
        out.push({ date: a.date, kind: "ESCROW", amount: -escrow });
        balance -= escrow;
      }
      i++;
    }
  }
  return out;
}

export type PayoffPoint = { month: Month; balance: number };
export type Payoff = {
  months: number;
  payoffMonth: Month | null;
  totalInterest: number;
  points: PayoffPoint[];
};

/** Project future balances paying `payment` (including escrow) every month starting `from`. */
export function projectLoan(owed: number, term: LoanTerm, payment: number, from: Month): Payoff {
  const toPrincipal = payment - term.escrow;
  const rate = term.interestRate / 100000 / 12;
  const points: PayoffPoint[] = [];
  if (owed <= 0) return { months: 0, payoffMonth: from, totalInterest: 0, points };
  if (toPrincipal <= Math.round(owed * rate)) return { months: Infinity, payoffMonth: null, totalInterest: Infinity, points };
  let b = owed;
  let interest = 0;
  let n = 0;
  let month = from;
  while (b > 0 && n < 1200) {
    const i = Math.round(b * rate);
    interest += i;
    b = Math.max(0, b + i - toPrincipal);
    n++;
    points.push({ month, balance: -b });
    month = addMonths(month, 1);
  }
  return { months: n, payoffMonth: addMonths(from, n - 1), totalInterest: interest, points };
}

/** Month-end balances (including accruals) for every month from first activity through `through`. */
export function loanHistory(activity: LoanActivity[], accruals: Accrual[], through: Month): PayoffPoint[] {
  const rows = [...activity, ...accruals].sort((a, b) => a.date.localeCompare(b.date));
  if (rows.length === 0) return [];
  const out: PayoffPoint[] = [];
  let b = 0;
  let i = 0;
  for (const month of monthRange(rows[0]!.date.slice(0, 7), through)) {
    while (i < rows.length && rows[i]!.date.slice(0, 7) === month) b += rows[i++]!.amount;
    out.push({ month, balance: b });
  }
  return out;
}
