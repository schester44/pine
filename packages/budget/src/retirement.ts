export interface RetirementInput {
  /** Starting balance and monthly amounts in cents, expressed in today's dollars. */
  assets: number;
  monthlyContribution: number;
  /** If present, salary-based contributions are added to the fixed monthly amount. */
  salaryPlan?: RetirementSalaryPlan;
  monthlySpending: number | null;
  monthlyOtherIncome: number;
  /** Months from today until pension / Social Security starts. Defaults to already available. */
  otherIncomeStartsIn?: number;
  months: number;
  /** Real annual return and initial annual withdrawal rate in basis points. */
  realReturnBps: number;
  withdrawalBps: number;
}

export interface RetirementSalaryPlan {
  annualSalary: number;
  realSalaryGrowthBps: number;
  employeeRateBps: number;
  /** Fixed annual contribution in today's dollars, instead of a percentage of pay. */
  annualEmployee?: number;
  matchRateBps: number;
  matchCapBps: number;
}

export function monthlyRetirementContribution(
  annualSalary: number,
  employeeRateBps: number,
  matchRateBps: number,
  matchCapBps: number,
  annualEmployee?: number,
) {
  const employeeAnnual = annualEmployee === undefined ? annualSalary * employeeRateBps / 10_000 : Math.min(annualEmployee, annualSalary);
  const employee = Math.round(employeeAnnual / 12);
  const employer = Math.round(Math.min(employeeAnnual, annualSalary * matchCapBps / 10_000) * (matchRateBps / 10_000) / 12);
  return { employee, employer, total: employee + employer };
}

export function salaryContributionAtYear(plan: RetirementSalaryPlan, year: number) {
  const salary = Math.round(plan.annualSalary * (1 + plan.realSalaryGrowthBps / 10_000) ** year);
  return monthlyRetirementContribution(salary, plan.employeeRateBps, plan.matchRateBps, plan.matchCapBps, plan.annualEmployee);
}

/** Constant real investment returns, with end-of-month contributions. Salary resets annually. */
function* portfolioOverTime(input: Omit<RetirementInput, "months">, maxMonths: number) {
  const growth = (1 + input.realReturnBps / 10_000) ** (1 / 12);
  let portfolio = input.assets;
  let contribution = input.monthlyContribution;
  yield Math.round(portfolio);
  for (let month = 0; month < maxMonths; month++) {
    if (input.salaryPlan && month % 12 === 0) {
      contribution = input.monthlyContribution + salaryContributionAtYear(input.salaryPlan, month / 12).total;
    }
    portfolio = portfolio * growth + contribution;
    yield Math.round(portfolio);
  }
}

export function projectRetirement(input: RetirementInput) {
  let portfolio = input.assets;
  for (const balance of portfolioOverTime(input, input.months)) portfolio = balance;
  return retirementAtBalance(input, portfolio, input.months);
}

function retirementAtBalance(input: Omit<RetirementInput, "months">, portfolio: number, months: number) {
  const { monthlySpending, monthlyOtherIncome, withdrawalBps } = input;
  const bridgeMonths = Math.max(0, (input.otherIncomeStartsIn ?? 0) - months);
  // Reserve the missing pension/benefit payments in cash before they start. Don't assume
  // real growth on the bridge, or reserve more per month than the spending target needs.
  const bridgeNeeded = monthlySpending === null ? 0 : bridgeMonths * Math.min(monthlyOtherIncome, monthlySpending);
  const spendablePortfolio = Math.max(portfolio, 0);
  const bridgeFunded = Math.min(spendablePortfolio, bridgeNeeded);
  const portfolioIncome = Math.floor((spendablePortfolio - bridgeFunded) * withdrawalBps / 120_000)
    + (bridgeMonths > 0 ? Math.floor(bridgeFunded / bridgeMonths) : 0);
  const monthlyIncome = portfolioIncome + (bridgeMonths === 0 ? monthlyOtherIncome : 0);
  const requiredPortfolio = monthlySpending === null ? null
    : bridgeNeeded + Math.ceil(Math.max(0, monthlySpending - monthlyOtherIncome) * 120_000 / withdrawalBps);
  return {
    portfolio,
    portfolioIncome,
    monthlyIncome,
    bridgeNeeded,
    requiredPortfolio,
    monthlyDifference: monthlySpending === null ? null : monthlyIncome - monthlySpending,
  };
}

/** First month the portfolio reaches the spending target, including any income bridge. */
export function earliestRetirement(input: Omit<RetirementInput, "months">, maxMonths: number) {
  if (input.monthlySpending === null || input.monthlySpending <= 0) return null;
  let months = 0;
  for (const portfolio of portfolioOverTime(input, maxMonths)) {
    const { requiredPortfolio } = retirementAtBalance(input, portfolio, months);
    if (requiredPortfolio !== null && portfolio >= requiredPortfolio) return { months, portfolio };
    months++;
  }
  return null;
}
