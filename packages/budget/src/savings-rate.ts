import { addMonths, monthOf, monthRange, type Month } from "./months";

export interface SavingsAccount {
  id: string;
  type: string;
  onBudget: boolean;
}

export interface SavingsLine {
  date: string;
  accountId: string;
  amount: number;
  categoryKind: string | null;
  payee: string | null;
  transferAccountId: string | null;
}

interface Totals {
  income: number;
  spending: number;
  savingsTransfers: number;
  investmentTransfers: number;
}

const empty = (): Totals => ({ income: 0, spending: 0, savingsTransfers: 0, investmentTransfers: 0 });
const rate = ({ income, spending }: Totals) => (income > 0 ? (income - spending) / income : null);
const summarize = (totals: Totals) => ({ ...totals, saved: totals.income - totals.spending, rate: rate(totals) });

function sum(months: Totals[]): Totals {
  const total = empty();
  for (const month of months) {
    total.income += month.income;
    total.spending += month.spending;
    total.savingsTransfers += month.savingsTransfers;
    total.investmentTransfers += month.investmentTransfers;
  }
  return total;
}

function classify(line: SavingsLine, account: SavingsAccount, other: SavingsAccount | undefined): [keyof Totals, number] | undefined {
  const { amount, categoryKind, payee, transferAccountId } = line;
  if (transferAccountId) {
    if (!other) return;
    // Count a checking/savings pair once, normally on the checking side. If only savings
    // is on budget, use its side instead (the report doesn't read tracking-side rows).
    if (account.type === "CHECKING" && other.type === "SAVINGS") return ["savingsTransfers", -amount];
    if (account.type === "SAVINGS" && other.type === "CHECKING") {
      if (!other.onBudget) return ["savingsTransfers", amount];
      return;
    }
    if (other.type === "INVESTMENT") return ["investmentTransfers", -amount];
    if (other.onBudget) return;
    // Other tracking transfers can be budget expenses, e.g. paying a mortgage.
    if (categoryKind === "NORMAL") return ["spending", -amount];
    return;
  }

  if (payee === "Starting Balance" || payee === "Balance Update" || payee === "Reconciliation Balance Adjustment") return;
  if (categoryKind === "READY_TO_ASSIGN") return ["income", amount];
  if (categoryKind === "NORMAL") return ["spending", -amount];
}

export const SAVINGS_RATE_MONTHS = 12;
export const SAVINGS_RATE_LOOKBACK = SAVINGS_RATE_MONTHS * 2 - 1;

/** Take-home savings and net transfers from approved budget lines, one line per split part. */
export function savingsRate(accounts: SavingsAccount[], lines: SavingsLine[], today: string) {
  const currentMonth = monthOf(today);
  const first = addMonths(currentMonth, -SAVINGS_RATE_LOOKBACK);
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const totals = new Map(monthRange(first, currentMonth).map((month) => [month, empty()]));
  let firstActivity: Month | undefined;
  for (const line of lines) {
    if (line.date > today || !line.amount) continue;
    const month = monthOf(line.date);
    const total = totals.get(month);
    const account = byId.get(line.accountId);
    if (!total || !account?.onBudget || account.type === "INVESTMENT") continue;
    const value = classify(line, account, line.transferAccountId ? byId.get(line.transferAccountId) : undefined);
    if (!value) continue;
    total[value[0]] += value[1];
    if (firstActivity === undefined || month < firstActivity) firstActivity = month;
  }

  const completed = [...totals.entries()].filter(([month]) => firstActivity !== undefined && month >= firstActivity && month < currentMonth);
  const recent = completed.slice(-SAVINGS_RATE_MONTHS);
  return {
    current: { month: currentMonth, ...summarize(totals.get(currentMonth)!) },
    summary: summarize(sum(recent.map(([, total]) => total))),
    months: recent.map(([month, total], index) => {
      const end = completed.length - recent.length + index + 1;
      // Pool income and spending, rather than averaging the monthly percentages.
      const rollingRate = end >= SAVINGS_RATE_MONTHS
        ? rate(sum(completed.slice(end - SAVINGS_RATE_MONTHS, end).map(([, t]) => t)))
        : null;
      return { month, ...summarize(total), rollingRate };
    }),
  };
}
