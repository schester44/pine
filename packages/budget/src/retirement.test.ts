import { expect, test } from "vitest";
import { earliestRetirement, monthlyRetirementContribution, projectRetirement, salaryContributionAtYear, type RetirementSalaryPlan } from "./retirement";

const input = {
  assets: 10_000_000,
  months: 12,
  monthlyContribution: 0,
  realReturnBps: 400,
  withdrawalBps: 400,
  monthlySpending: 500_000,
  monthlyOtherIncome: 200_000,
};

test("compounds at the chosen real annual return and reduces the portfolio target by other income", () => {
  expect(projectRetirement(input)).toEqual({
    portfolio: 10_400_000,
    portfolioIncome: 34_666,
    monthlyIncome: 234_666,
    bridgeNeeded: 0,
    requiredPortfolio: 90_000_000,
    monthlyDifference: -265_334,
  });
});

test("zero real growth adds only contributions and immediate retirement adds none", () => {
  expect(projectRetirement({ ...input, realReturnBps: 0, monthlyContribution: 100_000 }).portfolio).toBe(11_200_000);
  expect(projectRetirement({ ...input, months: 0, monthlyContribution: 100_000 }).portfolio).toBe(10_000_000);
  expect(projectRetirement({ ...input, months: 1, assets: 0, monthlyContribution: 100_000 }).portfolio).toBe(100_000);
});

test("does not report a target gap before spending is entered or require assets if other income covers spending", () => {
  expect(projectRetirement({ ...input, monthlySpending: null })).toMatchObject({ requiredPortfolio: null, monthlyDifference: null });
  expect(projectRetirement({ ...input, monthlySpending: 100_000 })).toMatchObject({ requiredPortfolio: 0, monthlyDifference: 134_666 });
});

test("employer matches the actual employee contribution up to the stated share of salary", () => {
  // $120,000 annual salary, 50% match on the first 6% of pay contributed.
  expect(monthlyRetirementContribution(12_000_000, 1_000, 5_000, 600))
    .toEqual({ employee: 100_000, employer: 30_000, total: 130_000 });
  expect(monthlyRetirementContribution(12_000_000, 400, 5_000, 600))
    .toEqual({ employee: 40_000, employer: 20_000, total: 60_000 });
  expect(monthlyRetirementContribution(12_000_000, 0, 5_000, 600).employer).toBe(0);
  expect(monthlyRetirementContribution(12_000_000, 1_000, 5_000, 0).employer).toBe(0);
});

test("a fixed 401(k) contribution stays the same in real dollars as the salary-based match changes", () => {
  const salaryPlan: RetirementSalaryPlan = {
    annualSalary: 24_000_000, realSalaryGrowthBps: 1_000, employeeRateBps: 0,
    annualEmployee: 2_450_000, matchRateBps: 10_000, matchCapBps: 400,
  };
  expect(salaryContributionAtYear(salaryPlan, 0)).toEqual({ employee: 204_167, employer: 80_000, total: 284_167 });
  expect(salaryContributionAtYear(salaryPlan, 1)).toEqual({ employee: 204_167, employer: 88_000, total: 292_167 });
  expect(salaryContributionAtYear({ ...salaryPlan, realSalaryGrowthBps: -1_000 }, 1).employer).toBe(72_000);
  const projection = { ...input, assets: 0, months: 24, realReturnBps: 0, monthlyContribution: 0, salaryPlan };
  expect(projectRetirement(projection).portfolio).toBe((284_167 + 292_167) * 12);
  expect(projectRetirement({ ...projection, monthlyContribution: 30_000 }).portfolio).toBe((284_167 + 292_167) * 12 + 720_000);
});

test("retiring before pension starts requires an additional cash reserve", () => {
  expect(projectRetirement({ ...input, otherIncomeStartsIn: 24 })).toMatchObject({
    bridgeNeeded: 2_400_000, requiredPortfolio: 92_400_000, monthlyIncome: 226_666,
  });
  expect(projectRetirement({ ...input, otherIncomeStartsIn: 12 })).toMatchObject({ bridgeNeeded: 0, requiredPortfolio: 90_000_000 });
});

test("finds the first month the portfolio reaches the target including delayed income", () => {
  const planning = { ...input, assets: 90_000_000, realReturnBps: 0, monthlyContribution: 200_000, otherIncomeStartsIn: 24 };
  expect(earliestRetirement(planning, 11)).toBeNull();
  expect(earliestRetirement(planning, 12)).toEqual({ months: 12, portfolio: 92_400_000 });
  expect(earliestRetirement({ ...planning, otherIncomeStartsIn: 0 }, 12)).toEqual({ months: 0, portfolio: 90_000_000 });
  expect(earliestRetirement({ ...planning, monthlySpending: null }, 12)).toBeNull();
});
