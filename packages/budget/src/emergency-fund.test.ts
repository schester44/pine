import { expect, test } from "vitest";
import { emergencyFundRunway } from "./emergency-fund";

const categories = [
  { id: "reserve", available: 1_200_000, spent: 0 },
  { id: "extra", available: 600_000, spent: 0 },
  { id: "housing", available: 200_000, spent: 2_400_000 },
  { id: "food", available: 50_000, spent: 1_200_000 },
];

test("runway uses only selected reserves and averages essential costs over the same completed months", () => {
  expect(emergencyFundRunway(categories, 12, {
    reserveIds: ["reserve", "extra", "missing"], essentialIds: ["housing", "food"],
  })).toMatchObject({ reserve: 1_800_000, reserveCount: 2, monthly: 300_000, months: 6 });
});

test("a monthly override works without history, but zero expenses do not produce a runway", () => {
  expect(emergencyFundRunway(categories, 0, { reserveIds: ["reserve"], monthlyOverride: 400_000 }))
    .toMatchObject({ estimatedMonthly: null, monthly: 400_000, months: 3 });
  expect(emergencyFundRunway(categories, 0, { reserveIds: ["reserve"] }).months).toBeNull();
  expect(emergencyFundRunway(categories, 12, { reserveIds: ["reserve"], essentialIds: ["extra"] }).months).toBeNull();
});

test("the goal reports what is left to save or how much is already above target", () => {
  const settings = { reserveIds: ["reserve"], monthlyOverride: 300_000 };
  expect(emergencyFundRunway(categories, 0, settings)).toMatchObject({
    goalMonths: 3, goal: { remaining: 0, surplus: 300_000, progress: 1 },
  });
  expect(emergencyFundRunway(categories, 0, { ...settings, goalMonths: 6 })).toMatchObject({
    goalMonths: 6, goal: { remaining: 600_000, surplus: 0, progress: 2 / 3 },
  });
  expect(emergencyFundRunway(categories, 0, { ...settings, goalMonths: 4 }).goal)
    .toEqual({ remaining: 0, surplus: 0, progress: 1 });
  expect(emergencyFundRunway(categories, 0, { ...settings, goalMonths: 0 }).goalMonths).toBe(3);
});

test("overdrawn reserve categories reduce the combined available reserve, floored at zero", () => {
  const overdrawn = [...categories, { id: "overdrawn", available: -1_300_000, spent: 0 }];
  expect(emergencyFundRunway(overdrawn, 12, { reserveIds: ["reserve", "overdrawn"], essentialIds: ["food"] }))
    .toMatchObject({ reserve: 0, months: 0 });
});
