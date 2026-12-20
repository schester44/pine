import { describe, expect, test } from "vitest";
import { planUnderfunded } from "./auto-assign";

describe("planUnderfunded", () => {
  const cats = [
    { id: "a", needed: 100_00 },
    { id: "b", needed: 0 },
    { id: "c", needed: 50_00 },
    { id: "d", needed: 30_00 },
  ];

  test("funds everything when there is enough", () => {
    const p = planUnderfunded(cats, 500_00);
    expect(p.funded.map((f) => [f.id, f.amount, f.full])).toEqual([["a", 100_00, true], ["c", 50_00, true], ["d", 30_00, true]]);
    expect(p.total).toBe(180_00);
    expect(p.needed).toBe(180_00);
  });

  test("runs out in order: one partial, the rest unfunded", () => {
    const p = planUnderfunded(cats, 120_00);
    expect(p.funded.map((f) => [f.id, f.amount, f.full])).toEqual([["a", 100_00, true], ["c", 20_00, false]]);
    expect(p.unfunded.map((c) => c.id)).toEqual(["d"]);
    expect(p.total).toBe(120_00);
  });

  test("nothing to assign when Ready to Assign is zero or negative", () => {
    expect(planUnderfunded(cats, 0).funded).toEqual([]);
    expect(planUnderfunded(cats, -50_00).total).toBe(0);
  });
});
