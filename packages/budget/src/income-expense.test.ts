import { expect, test } from "vitest";
import { incomeExpense } from "./income-expense";

test("income v expense: income by payee, expenses by group, net, empty rows dropped", () => {
  const t = incomeExpense({
    from: "2026-10",
    to: "2026-11",
    income: [
      { month: "2026-10", accountId: "a", payeeId: "job", amount: 500000 },
      { month: "2026-11", accountId: "a", payeeId: "bank", amount: 1200 },
      { month: "2026-11", accountId: "b", payeeId: "job", amount: 999 }, // account filtered out
      { month: "2026-09", accountId: "a", payeeId: "job", amount: 777 }, // outside range
    ],
    spending: [
      { month: "2026-10", accountId: "a", categoryId: "rent", spent: 200000 },
      { month: "2026-11", accountId: "a", categoryId: "food", spent: 30000 },
      { month: "2026-11", accountId: "a", categoryId: "home", spent: -1772 }, // refund
      { month: "2026-11", accountId: "a", categoryId: "fun", spent: 0 },
    ],
    includeIncome: (r) => r.accountId === "a",
    includeSpending: () => true,
    incomeOrder: (keys) => [...keys].sort(),
    groupOrder: [
      { id: "bills", categoryIds: ["rent"] },
      { id: "life", categoryIds: ["food", "home", "fun"] },
      { id: "empty", categoryIds: ["x"] },
    ],
  });
  expect(t.months).toEqual(["2026-10", "2026-11"]);
  expect(t.income.rows.map((r) => [r.key, r.byMonth])).toEqual([
    ["bank", [0, 1200]],
    ["job", [500000, 0]],
  ]);
  expect(t.income.byMonth).toEqual([500000, 1200]);
  expect(t.expense.map((g) => [g.key, g.byMonth, g.rows.map((r) => r.key)])).toEqual([
    ["bills", [-200000, 0], ["rent"]],
    ["life", [0, -28228], ["food", "home"]],
  ]);
  expect(t.expenseTotal).toEqual({ key: "expense", byMonth: [-200000, -28228], total: -228228, average: -114114 });
  expect(t.net.byMonth).toEqual([300000, -27028]);
  expect(t.net.average).toBe(136486);
});
