import { describe, expect, test } from "vitest";
import { buildAccruals, loanHistory, projectLoan } from "./loans";

// A made-up $120,000 loan at 6% (0.5% a month), $1,000 payments with $200 escrow.
const terms = [{ effectiveMonth: "2025-01", interestRate: 6000, escrow: 20000, minimumPayment: 100000 }];
const activity = [
  { date: "2025-01-10", amount: -12000000 }, // opening balance
  { date: "2025-02-05", amount: 100000 },
  { date: "2025-03-05", amount: 100000 },
];

describe("buildAccruals", () => {
  const acc = buildAccruals(activity, terms, "2025-03");

  test("interest on the 1st, on last month's ending balance; none in the opening month", () =>
    expect(acc.filter((a) => a.kind === "INTEREST")).toEqual([
      { date: "2025-02-01", kind: "INTEREST", amount: -60000 }, // 120,000 × 0.5%
      { date: "2025-03-01", kind: "INTEREST", amount: -59900 }, // 119,800 × 0.5%
    ]));

  test("escrow comes out of payments, not the opening balance", () =>
    expect(acc.filter((a) => a.kind === "ESCROW")).toEqual([
      { date: "2025-02-05", kind: "ESCROW", amount: -20000 },
      { date: "2025-03-05", kind: "ESCROW", amount: -20000 },
    ]));

  test("month-end balances include accruals", () =>
    expect(loanHistory(activity, acc, "2025-03").map((p) => p.balance)).toEqual([-12000000, -11980000, -11959900]));

  test("terms change from their effective month", () => {
    const changed = [...terms, { effectiveMonth: "2025-03", interestRate: 0, escrow: 0, minimumPayment: 100000 }];
    const a = buildAccruals(activity, changed, "2025-03");
    expect(a.filter((x) => x.date >= "2025-03")).toEqual([]);
  });
});

describe("projectLoan", () => {
  const term = terms[0]!;

  test("pays off when the payment beats interest", () => {
    const p = projectLoan(100000, { ...term, escrow: 0 }, 50000, "2026-01");
    // 1,000 → 505 (1,000 + 5 − 500) → 7.53 → paid off in month 3.
    expect([p.months, p.payoffMonth, p.totalInterest]).toEqual([3, "2026-03", 500 + 253 + 4]);
  });

  test("escrow doesn't reduce principal", () => {
    const without = projectLoan(12000000, { ...term, escrow: 0 }, 100000, "2026-01");
    const withEscrow = projectLoan(12000000, term, 100000, "2026-01");
    expect(withEscrow.months).toBeGreaterThan(without.months);
  });

  test("never pays off if the payment only covers interest", () =>
    expect(projectLoan(12000000, term, 80000, "2026-01").payoffMonth).toBeNull());
});
