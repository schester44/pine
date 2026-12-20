import { describe, expect, test } from "vitest";
import { paymentForPayoff, projectDebt, targetNeeded, weekdayCount } from "./targets";

const input = { assigned: 0, carryover: 0, available: 0, activity: 0 };

describe("targets", () => {
  test("weekly target multiplies by weekday occurrences", () => {
    expect(weekdayCount("2026-12", 6)).toBe(4); // Saturdays in Dec 2026
    expect(targetNeeded({ cadence: "WEEKLY", behavior: "SET_ASIDE", amount: 50_00, dayOfWeek: 6 }, "2026-12", input)).toBe(200_00);
  });

  test("refill only tops up what's missing", () => {
    const spec = { cadence: "MONTHLY", behavior: "REFILL", amount: 300_00 } as const;
    expect(targetNeeded(spec, "2026-12", { ...input, carryover: 120_00 })).toBe(180_00);
  });

  test("yearly target spreads the remainder over months left, rolling to next year", () => {
    const spec = { cadence: "YEARLY", behavior: "SET_ASIDE", amount: 1200_00, dueDate: "2027-05-15" } as const;
    expect(targetNeeded(spec, "2026-12", input)).toBe(200_00); // Dec..May = 6 months
    expect(targetNeeded(spec, "2026-12", { ...input, carryover: 600_00 })).toBe(100_00);
    // after the due month it rolls to May 2028: Jun 2027..May 2028 = 12 months
    expect(targetNeeded(spec, "2027-06", input)).toBe(100_00);
  });

  test("one-time custom target stops after its date", () => {
    const spec = { cadence: "CUSTOM", behavior: "SET_ASIDE", amount: 500_00, dueDate: "2027-01-31", repeats: false } as const;
    expect(targetNeeded(spec, "2026-12", input)).toBe(250_00);
    expect(targetNeeded(spec, "2027-02", input)).toBe(0);
  });

  test("debt projection: zero interest and with interest", () => {
    expect(projectDebt(949_25, 0, 49_95, "2026-12").months).toBe(20);
    const p = projectDebt(10000_00, 600, 500_00, "2027-01");
    expect(p.months).toBe(22); // 21 full payments + a partial one
    expect(p.totalInterest).toBeGreaterThan(500_00);
    expect(p.totalInterest).toBeLessThan(600_00);
    expect(projectDebt(10000_00, 2400, 100_00, "2027-01").months).toBe(Infinity);
    expect(paymentForPayoff(1200_00, 0, 12)).toBe(100_00);
  });
});
