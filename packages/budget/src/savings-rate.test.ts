import { expect, test } from "vitest";
import { savingsRate, type SavingsLine } from "./savings-rate";

const accounts = [
  { id: "checking", type: "CHECKING", onBudget: true },
  { id: "savings", type: "SAVINGS", onBudget: true },
  { id: "fidelity", type: "INVESTMENT", onBudget: false },
  { id: "card", type: "CREDIT_CARD", onBudget: true },
  { id: "mortgage", type: "MORTGAGE", onBudget: false },
];

const line = (amount: number, fields: Partial<SavingsLine> = {}): SavingsLine => ({
  date: "2026-11-15", accountId: "checking", amount, categoryKind: null, payee: null, transferAccountId: null, ...fields,
});

test("net savings and investment transfers are visible but do not change the rate", () => {
  const report = savingsRate(accounts, [
    line(600_000, { categoryKind: "READY_TO_ASSIGN" }),
    line(-410_000, { accountId: "card", categoryKind: "NORMAL" }),
    line(10_000, { accountId: "card", categoryKind: "NORMAL" }), // refund
    line(-400_000, { transferAccountId: "card" }), // payment, not another expense
    line(-70_000, { transferAccountId: "savings" }),
    line(70_000, { accountId: "savings", transferAccountId: "checking" }),
    line(20_000, { transferAccountId: "savings" }),
    line(-20_000, { accountId: "savings", transferAccountId: "checking" }),
    line(-170_000, { transferAccountId: "fidelity", categoryKind: "NORMAL" }),
    line(170_000, { accountId: "fidelity", transferAccountId: "checking" }),
    line(20_000, { transferAccountId: "fidelity", categoryKind: "READY_TO_ASSIGN" }),
    line(10_000, { accountId: "fidelity", payee: "Balance Update" }),
  ], "2026-12-18");
  expect(report.summary).toEqual({
    income: 600_000, spending: 400_000, saved: 200_000, rate: 1 / 3,
    savingsTransfers: 50_000, investmentTransfers: 150_000,
  });
});

test("adjustments aren't income, mortgage transfers still count, and current and future activity stay out of the summary", () => {
  const report = savingsRate(accounts, [
    line(25_000, { date: "2026-09-01", payee: "Starting Balance", categoryKind: "READY_TO_ASSIGN" }),
    line(10_000, { payee: "Reconciliation Balance Adjustment", categoryKind: "READY_TO_ASSIGN" }),
    line(-150_000, { transferAccountId: "mortgage", categoryKind: "NORMAL" }),
    line(600_000, { date: "2026-12-01", categoryKind: "READY_TO_ASSIGN" }),
    line(600_000, { date: "2026-12-20", categoryKind: "READY_TO_ASSIGN" }),
  ], "2026-12-18");
  expect(report.months.map((m) => m.month)).toEqual(["2026-11"]);
  expect(report.summary).toMatchObject({ income: 0, spending: 150_000, saved: -150_000, rate: null });
  expect(report.current).toMatchObject({ income: 600_000, rate: 1 });
});

test("trailing rate uses pooled income, includes months without income, and requires 12 months of history", () => {
  const report = savingsRate(accounts, [
    line(100_000, { date: "2025-12-01", categoryKind: "READY_TO_ASSIGN" }),
    line(-50_000, { date: "2026-01-01", categoryKind: "NORMAL" }),
    line(300_000, { categoryKind: "READY_TO_ASSIGN" }),
    line(-250_000, { categoryKind: "NORMAL" }),
  ], "2026-12-01");
  expect(report.months).toHaveLength(12);
  expect(report.months[0]).toMatchObject({ rate: 1, rollingRate: null });
  expect(report.months[1]).toMatchObject({ rate: null, saved: -50_000 });
  expect(report.months.at(-1)?.rollingRate).toBe(0.25);
  expect(report.summary.rate).toBe(0.25);
});
