// Income v Expense: a month-by-month table. Income = inflows to Ready to Assign, by payee.
// Expense = spending per category (see spending.ts), grouped by category group and shown as
// negative numbers (refunds positive). Net income = income + expense.

import { monthRange, type Month } from "./months";
import type { SpendingRow } from "./spending";

export interface IncomeRow {
  month: Month;
  accountId: string;
  payeeId: string | null;
  amount: number; // cents, positive = income
}

export interface IvERow {
  key: string;
  byMonth: number[]; // one per month in the range
  total: number;
  average: number;
}

export interface IvEGroup extends IvERow {
  rows: IvERow[];
}

export interface IncomeExpense {
  months: Month[];
  income: IvEGroup; // one group: "All Income Sources", rows by payee
  expense: IvEGroup[]; // per category group (order of `groupOrder`), rows per category
  expenseTotal: IvERow;
  net: IvERow;
}

const row = (key: string, byMonth: number[]): IvERow => {
  const total = byMonth.reduce((s, v) => s + v, 0);
  return { key, byMonth, total, average: byMonth.length ? Math.round(total / byMonth.length) : 0 };
};

const sumRows = (key: string, rows: IvERow[], n: number) =>
  row(
    key,
    Array.from({ length: n }, (_, i) => rows.reduce((s, r) => s + r.byMonth[i]!, 0)),
  );

/**
 * Builds the table for [from, to]. Rows that are zero in every month are left out. Income rows
 * are sorted by name via `incomeOrder` (payee keys in display order); expense groups and their
 * categories follow `groupOrder` (the plan order).
 */
export function incomeExpense(input: {
  from: Month;
  to: Month;
  income: IncomeRow[];
  spending: SpendingRow[];
  includeIncome: (r: IncomeRow) => boolean;
  includeSpending: (r: SpendingRow) => boolean;
  incomeOrder: (keys: string[]) => string[];
  groupOrder: Array<{ id: string; categoryIds: string[] }>;
}): IncomeExpense {
  const months = monthRange(input.from, input.to);
  const idx = new Map(months.map((m, i) => [m, i]));
  const n = months.length;
  const blank = () => new Array<number>(n).fill(0);

  const byPayee = new Map<string, number[]>();
  for (const r of input.income) {
    const i = idx.get(r.month);
    if (i === undefined || !input.includeIncome(r)) continue;
    const k = r.payeeId ?? "";
    const v = byPayee.get(k) ?? blank();
    v[i]! += r.amount;
    byPayee.set(k, v);
  }
  const incomeRows = input
    .incomeOrder([...byPayee.keys()])
    .map((k) => row(k, byPayee.get(k)!))
    .filter((r) => r.byMonth.some((v) => v !== 0));
  const income: IvEGroup = { ...sumRows("income", incomeRows, n), rows: incomeRows };

  const byCategory = new Map<string, number[]>();
  for (const r of input.spending) {
    const i = idx.get(r.month);
    if (i === undefined || !input.includeSpending(r)) continue;
    const v = byCategory.get(r.categoryId) ?? blank();
    v[i]! -= r.spent;
    byCategory.set(r.categoryId, v);
  }
  const expense: IvEGroup[] = [];
  for (const g of input.groupOrder) {
    const rows = g.categoryIds
      .filter((c) => byCategory.get(c)?.some((v) => v !== 0))
      .map((c) => row(c, byCategory.get(c)!));
    if (rows.length) expense.push({ ...sumRows(g.id, rows, n), rows });
  }
  const expenseTotal = sumRows("expense", expense, n);
  const net = row(
    "net",
    income.byMonth.map((v, i) => v + expenseTotal.byMonth[i]!),
  );
  return { months, income, expense, expenseTotal, net };
}
