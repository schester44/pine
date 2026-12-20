import { expect, test } from "vitest";
import { categorySpendingHistory } from "./category-spending-history";
import { computeBudget, type EngineInput } from "./engine";

const line = (date: string, amount: number) => ({ date, amount, categoryId: "dining", accountId: "checking", transferAccountId: null });
const input: EngineInput = {
  accounts: [{ id: "checking", onBudget: true, isCredit: false }],
  categories: [{ id: "dining", kind: "NORMAL" }],
  firstMonth: "2025-09",
  lines: [],
  assigned: [],
};

test("averages net spending over prior months, including quiet months but excluding the viewed month", () => {
  const result = computeBudget({ ...input, lines: [
    line("2025-12-01", -9_000), // outside the 12-month window
    line("2026-03-01", -18_000),
    line("2026-10-01", -60_000),
    line("2026-10-02", 6_000),
    line("2026-12-01", -30_000),
    line("2027-01-01", -90_000), // not part of either average
  ] }, "2027-01");

  expect(categorySpendingHistory(result, "dining", "2027-01")).toEqual({
    lastMonth: "2026-12", lastSpent: 30_000,
    recent: { months: 3, average: 28_000 },
    longer: { months: 12, average: 8_500, total: 102_000 },
  });
});

test("months before the category is first used don't dilute a new category's average", () => {
  const result = computeBudget({ ...input, lines: [line("2026-12-01", -30_000)],
    assigned: [{ month: "2026-11", amount: 40_000, categoryId: "dining" }],
  }, "2027-01");
  expect(categorySpendingHistory(result, "dining", "2026-11")).toBeNull();
  expect(categorySpendingHistory(result, "dining", "2027-01")?.recent).toEqual({ months: 2, average: 15_000 });
});
