import { describe, expect, it } from "vitest";
import { averageCumulative, cumulativeByDay, daysInMonth, projectMonth } from "./spending";

describe("spending pace", () => {
  it("runs a total per day, with refunds lowering it", () => {
    const daily = { "2026-02-01": 500, "2026-02-03": 1000, "2026-02-04": -300, "2026-03-01": 9999 };
    expect(cumulativeByDay(daily, "2026-02")).toHaveLength(28);
    expect(cumulativeByDay(daily, "2026-02", "2026-02-05")).toEqual([500, 500, 1500, 1200, 1200]);
  });

  it("averages months of different lengths", () => {
    expect(daysInMonth("2024-02")).toBe(29);
    expect(averageCumulative([[100, 200], [300, 400, 500]], 3)).toEqual([200, 300, 350]);
  });

  it("projects the rest of the month from the comparison month's remaining spending", () => {
    // Day 3 of 5: spent 400 so far; the other month spent 200 more after its day 3.
    expect(projectMonth([100, 300, 400], [50, 100, 150, 250, 350], 5)).toEqual([400, 500, 600]);
    // A shorter comparison month holds its final total.
    expect(projectMonth([100], [10, 30], 4)).toEqual([100, 120, 120, 120]);
    expect(projectMonth([100, 200], [10, 20], 2)).toEqual([]);
  });
});
