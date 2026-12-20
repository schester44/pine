import { expect, test } from "vitest";
import { averageSpending, EVERYTHING_ELSE, spendingBreakdown, spendingByMonth } from "./spending";

test("spending by month: refunds net out, filters apply, empty months count toward the average", () => {
  const rows = [
    { month: "2026-01", accountId: "a", categoryId: "food", spent: 5000 },
    { month: "2026-01", accountId: "a", categoryId: "food", spent: -1000 }, // refund
    { month: "2026-01", accountId: "b", categoryId: "rent", spent: 20000 },
    { month: "2026-03", accountId: "a", categoryId: "rent", spent: 3000 },
    { month: "2025-12", accountId: "a", categoryId: "rent", spent: 99999 }, // outside range
  ];
  const groupOf = (c: string) => (c === "food" ? "Food" : "Bills");
  const months = spendingByMonth(rows, "2026-01", "2026-03", (r) => r.accountId === "a", groupOf);
  expect(months).toEqual([
    { month: "2026-01", total: 4000, byKey: { Food: 4000 } },
    { month: "2026-02", total: 0, byKey: {} },
    { month: "2026-03", total: 3000, byKey: { Bills: 3000 } },
  ]);
  expect(averageSpending(months)).toBe(2333);
});

test("spending breakdown: sorted items, small slices folded, stats", () => {
  const rows = [
    { month: "2026-01", accountId: "a", categoryId: "rent", spent: 60000, outflows: 1, largest: 60000, largestPayee: "Landlord" },
    { month: "2026-02", accountId: "a", categoryId: "food", spent: 30000, outflows: 25, largest: 4000, largestPayee: "Store" },
    { month: "2026-02", accountId: "a", categoryId: "gas", spent: 1000, outflows: 2, largest: 600, largestPayee: "Shell" },
    { month: "2026-02", accountId: "a", categoryId: "fun", spent: 1000, outflows: 1, largest: 1000, largestPayee: "Cinema" },
    { month: "2026-02", accountId: "a", categoryId: "gifts", spent: -500, outflows: 0, largest: 0, largestPayee: null }, // net refund
  ];
  const b = spendingBreakdown(rows, "2026-01", "2026-02", () => true, (id) => id, { minShare: 0.05 });
  expect(b.total).toBe(91500);
  expect(b.items.map((i) => i.key)).toEqual(["rent", "food", "gas", "fun"]);
  expect(b.slices.map((s) => [s.key, s.spent, s.members])).toEqual([
    ["rent", 60000, ["rent"]],
    ["food", 30000, ["food"]],
    [EVERYTHING_ELSE, 2000, ["gas", "fun"]],
  ]);
  expect(b.averageMonthly).toBe(45750);
  expect(b.averageDaily).toBe(Math.round(91500 / 59));
  expect(b.mostFrequent).toEqual({ key: "food", count: 25 });
  expect(b.largest).toEqual({ amount: 60000, payee: "Landlord", key: "rent" });
});

test("spending breakdown: daily average is over every day of the range (YNAB)", () => {
  const rows = [{ month: "2026-01", accountId: "a", categoryId: "x", spent: 23724397 }];
  const b = spendingBreakdown(rows, "2026-01", "2026-12", () => true, (id) => id);
  expect(b.averageMonthly).toBe(1977033);
  expect(b.averageDaily).toBe(64998);
});
