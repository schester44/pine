import { createFileRoute } from "@tanstack/react-router";
import { ArrowDownRight, ArrowUpRight, CalendarDays, ChevronDown, CircleCheck } from "lucide-react";
import { earliestRetirement, projectRetirement, salaryContributionAtYear, type RetirementInput, type RetirementSalaryPlan } from "@pine/budget";
import { MoneyInput, useDemoMode, useMoney } from "@/components/budget/demo-mode";
import { GroupedFilter } from "@/components/reports/grouped-filter";
import { useSavedFilters } from "@/components/reports/shared";
import { DataPanel, DataPanelBody, DataPanelHeader } from "@/components/ui/card";
import { getRetirementAccountsAction } from "@/entities/budget/actions";
import { parseMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authed/b/$budgetId/reports/retirement")({
  loader: ({ params }) => getRetirementAccountsAction({ data: { budgetId: params.budgetId } }),
  component: RetirementPage,
});

const defaults = {
  age: "", compareAge: "", salary: "", salaryGrowth: "0", annualEmployee: "", savingsRate: "", matchRate: "100", matchCap: "", contribution: "", extraInvesting: "",
  spending: "", cushion: "10", otherIncome: "", benefitAge: "", realReturn: "4", withdrawal: "4",
};
const MAX_AGE = 100;
const EMPLOYEE_401K_LIMIT_2026 = "24500";
type Inputs = typeof defaults;
type SavingsMode = "monthly" | "salary";
const accountGroups = [{ key: "investment", label: "Investment accounts" }];
const inputClass = "h-11 w-full rounded-lg border border-line bg-surface px-3 text-base tabular-nums outline-none focus:border-brand aria-invalid:border-neg";
const formatPercent = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 2 });
const wholeDollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const returnLabel = (bps: number) => formatPercent.format(bps / 10_000);

function moneyValue(raw: string) {
  const value = parseMoney(raw);
  return value !== null && Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000_000 ? value : null;
}

function numberValue(raw: string, min: number, max: number, scale = 1) {
  const value = Number(raw) * scale;
  const rounded = Math.round(value);
  return raw.trim() && rounded >= min && rounded <= max && Math.abs(value - rounded) < 1e-8 ? rounded : null;
}

function ageLabel(age: number, months: number) {
  const whole = age + Math.floor(months / 12);
  const extra = months % 12;
  return extra ? `${whole} + ${extra} mo.` : `${whole}`;
}

function RetirementPage() {
  const accounts = Route.useLoaderData();
  const { budgetId } = Route.useParams();
  const [saved, save] = useSavedFilters<Inputs & { excluded: string[]; mode: SavingsMode }>(`pine:retirement:${budgetId}`);
  const values = { ...defaults, ...saved };
  // Existing plans may have both salary and an active monthly override. Preserve which one was in use.
  const mode = saved.mode ?? (saved.contribution?.trim() || !(saved.annualEmployee?.trim() || saved.savingsRate?.trim()) ? "monthly" : "salary");
  const selectMode = (mode: SavingsMode) => {
    if (mode === "salary" && !values.annualEmployee.trim() && !values.savingsRate.trim()) {
      save({ mode, annualEmployee: EMPLOYEE_401K_LIMIT_2026 });
    } else {
      save({ mode });
    }
  };
  const money = useMoney();
  const demo = useDemoMode();
  const selected = accounts.filter((a) => !saved.excluded?.includes(a.id));
  const assets = selected.reduce((total, a) => total + a.balance, 0);

  const age = numberValue(values.age, 18, MAX_AGE);
  const compareDefault = Math.max(65, age ?? 0);
  const compareAge = values.compareAge === "" ? compareDefault : numberValue(values.compareAge, age ?? 18, MAX_AGE);
  const salary = moneyValue(values.salary);
  const salaryGrowth = numberValue(values.salaryGrowth, -1_000, 1_000, 100);
  const hasAnnualEmployee = !!values.annualEmployee.trim();
  const annualEmployee = hasAnnualEmployee ? moneyValue(values.annualEmployee) : null;
  const savingsRate = !hasAnnualEmployee && values.savingsRate.trim() ? numberValue(values.savingsRate, 0, 10_000, 100) : 0;
  const matchCap = values.matchCap.trim() ? numberValue(values.matchCap, 0, 10_000, 100) : 0;
  const matchRate = numberValue(values.matchRate, 0, 20_000, 100);
  const usesOverride = mode === "monthly";
  const needsSalary = !usesOverride && ((savingsRate ?? 0) > 0 || (annualEmployee ?? 0) > 0) && !salary;
  const salaryPlan: RetirementSalaryPlan | undefined = !usesOverride && salary !== null && salaryGrowth !== null && savingsRate !== null
    && (!hasAnnualEmployee || annualEmployee !== null) && matchCap !== null && matchRate !== null && !needsSalary
    ? { annualSalary: salary, realSalaryGrowthBps: salaryGrowth, employeeRateBps: savingsRate,
        annualEmployee: annualEmployee ?? undefined, matchRateBps: matchRate, matchCapBps: matchCap }
    : undefined;
  const calculated = salaryPlan ? salaryContributionAtYear(salaryPlan, 0) : null;
  const extraInvesting = moneyValue(values.extraInvesting);
  const fixedContribution = usesOverride ? (values.contribution.trim() ? moneyValue(values.contribution) : null) : extraInvesting;
  const contribution = fixedContribution !== null && (usesOverride || calculated !== null)
    ? fixedContribution + (calculated?.total ?? 0) : null;
  const spending = values.spending.trim() ? moneyValue(values.spending) : null;
  const cushion = numberValue(values.cushion, 0, 100);
  const targetSpending = spending !== null && cushion !== null ? Math.ceil(spending * (100 + cushion) / 100) : null;
  const otherIncome = moneyValue(values.otherIncome);
  const benefitAge = values.benefitAge.trim() ? numberValue(values.benefitAge, 18, MAX_AGE) : null;
  const needsBenefitAge = otherIncome !== null && otherIncome > 0;
  const baseReturn = numberValue(values.realReturn, -500, 1_000, 100);
  const withdrawal = numberValue(values.withdrawal, 10, 1_000, 100);
  const invalidSpending = !!values.spending.trim() && !spending;
  const assumptions: Omit<RetirementInput, "months"> | null = age !== null && contribution !== null && fixedContribution !== null && !invalidSpending && cushion !== null
    && otherIncome !== null && (!needsBenefitAge || benefitAge !== null) && baseReturn !== null && withdrawal !== null
    ? { assets, monthlyContribution: fixedContribution, salaryPlan, monthlySpending: targetSpending, monthlyOtherIncome: otherIncome,
        otherIncomeStartsIn: Math.max(0, ((benefitAge ?? age) - age) * 12), realReturnBps: baseReturn, withdrawalBps: withdrawal }
    : null;
  const input: RetirementInput | null = assumptions && age !== null && compareAge !== null
    ? { ...assumptions, months: (compareAge - age) * 12 } : null;

  const cases = assumptions ? [
    { label: "Lower return", rate: assumptions.realReturnBps - 200 },
    { label: "Middle", rate: assumptions.realReturnBps },
    { label: "Higher return", rate: assumptions.realReturnBps + 200 },
  ] : [];
  const scenarios = input ? cases.map(({ label, rate }) => ({ label, rate, ...projectRetirement({ ...input, realReturnBps: rate }) })) : [];
  const timing = assumptions && age !== null && targetSpending !== null ? cases.map(({ label, rate }) => ({
    label, rate, estimate: earliestRetirement({ ...assumptions, realReturnBps: rate }, (MAX_AGE - age) * 12),
  })) : [];
  const middle = scenarios[1];
  const comparisons = input && middle ? [
    { label: "Contribute $300 more per month", ...projectRetirement({ ...input, monthlyContribution: input.monthlyContribution + 30_000 }) },
    { label: "Retire two years later", ...projectRetirement({ ...input, months: input.months + 24 }) },
    ...(input.salaryPlan?.annualSalary ? [{
      label: "Salary grows 1 percentage point slower",
      ...projectRetirement({ ...input, salaryPlan: { ...input.salaryPlan, realSalaryGrowthBps: input.salaryPlan.realSalaryGrowthBps - 100 } }),
    }] : []),
  ] : [];
  const projectionMoney = (amount: number) => demo || (amount !== 0 && Math.abs(amount) < 100) ? money(amount) : wholeDollars.format(amount / 100);
  const signed = (amount: number) => `${amount > 0 ? "+" : ""}${projectionMoney(amount)}`;
  const middleTiming = timing[1];
  const estimate = middleTiming?.estimate;
  const extraMonths = estimate ? estimate.months % 12 : 0;
  const setupMessage = demo ? "Estimated ages are hidden in Demo mode."
    : age === null || !spending ? "Enter your age and monthly retirement spending to see an estimate."
    : needsSalary ? "Add your annual salary to include your 401(k) contributions."
    : usesOverride && !values.contribution.trim() ? "Enter what you save each month, or enter 0 if you aren’t contributing."
    : "Check your inputs, including More options, to see an estimate.";

  return (
    <div className="mx-auto max-w-4xl space-y-4 px-4 py-5 sm:px-6">
      <h1 className="page-title">Retirement Projection</h1>

      <DataPanel className="overflow-hidden">
        <DataPanelHeader title="When could I retire?" icon={<CalendarDays />} actions={
          <span className="text-xs text-ink-2">Today’s dollars</span>
        } />
        {middleTiming && age !== null && targetSpending !== null && !demo ? (
          <>
            <div className="grid gap-4 px-4 py-4 sm:grid-cols-2 sm:items-center sm:gap-6 sm:px-5 sm:py-5">
              <div>
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-2">
                  <span className="rounded-full border border-line bg-surface-2 px-2 py-0.5 font-semibold text-ink">Middle estimate</span>
                  <span className="tabular-nums">{returnLabel(middleTiming.rate)} real return</span>
                </p>
                <p className="mt-2 flex flex-wrap items-baseline gap-x-2 text-4xl font-semibold tracking-tight tabular-nums text-ink">
                  {estimate ? `Age ${age + Math.floor(estimate.months / 12)}` : "Not reached"}
                  {extraMonths > 0 && <span className="text-sm font-medium tracking-normal text-ink-2">+ {extraMonths} mo.</span>}
                </p>
                {!estimate && <p className="mt-1 text-xs text-ink-2">By age {MAX_AGE}</p>}
              </div>
              <dl className="flex flex-col justify-center gap-2.5 border-t border-line pt-3 text-sm text-ink sm:border-l sm:border-t-0 sm:py-1 sm:pl-6">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <dt className="text-ink-2">Projected portfolio</dt>
                  <dd className="font-semibold tabular-nums">{estimate ? projectionMoney(estimate.portfolio) : "—"}</dd>
                </div>
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <dt className="text-ink-2">Spending goal{cushion ? <span className="block text-xs text-ink-2">Includes {cushion}% cushion</span> : null}</dt>
                  <dd className="font-semibold tabular-nums">{projectionMoney(targetSpending)}<span className="font-normal text-ink-3">/mo</span></dd>
                </div>
              </dl>
            </div>
            <dl className="grid grid-cols-2 divide-x divide-line border-t border-line bg-surface-2">
              {timing.filter((s) => s !== middleTiming).map(({ label, rate, estimate }) => (
                <div key={label} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-4 py-2.5 sm:px-5">
                  <dt className="text-xs font-medium text-ink-2">{label} · {returnLabel(rate)}</dt>
                  <dd className="text-sm font-semibold tabular-nums text-ink">{estimate ? `Age ${ageLabel(age, estimate.months)}` : `Not reached by ${MAX_AGE}`}</dd>
                </div>
              ))}
            </dl>
          </>
        ) : <DataPanelBody className="text-sm text-ink-2">{setupMessage}</DataPanelBody>}
      </DataPanel>

      <DataPanel>
        <DataPanelBody className="space-y-4 pt-4">
          <div>
            <h2 className="font-semibold">Your plan</h2>
            <p className="mt-0.5 text-sm text-ink-3">Starts with {money(assets)} in {selected.length} investment account{selected.length === 1 ? "" : "s"}.</p>
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-3">
            <NumberInput label="Your age" value={values.age} invalid={!!values.age && age === null} min={18} max={MAX_AGE} step={1} placeholder="Age" onChange={(age) => save({ age })} />
            <DollarsInput label="Retirement spending / mo." value={values.spending} invalid={invalidSpending} minPositive placeholder="e.g. 6,000" onChange={(spending) => save({ spending })} />
          </div>

          <div className="space-y-3">
            <div className="text-sm font-semibold">How do you save for retirement?</div>
            <div role="group" aria-label="Contribution method" className="grid grid-cols-2 gap-1 rounded-full bg-surface-2 p-1 sm:max-w-sm">
              {(["monthly", "salary"] as const).map((option) => (
                <button key={option} type="button" aria-pressed={mode === option} onClick={() => selectMode(option)}
                  className={cn("min-h-10 rounded-full border px-2 text-sm font-medium", mode === option
                    ? "border-line bg-surface text-ink" : "border-transparent text-ink-2 hover:bg-surface-3")}>
                  {option === "monthly" ? "Monthly amount" : "401(k) & match"}
                </button>
              ))}
            </div>
            {usesOverride ? (
              <div className="max-w-sm space-y-1">
                <DollarsInput label="Total saved each month" value={values.contribution} invalid={!!values.contribution.trim() && contribution === null} placeholder="e.g. 2,500" onChange={(contribution) => save({ contribution })} />
                <p className="text-xs text-ink-3">Include your 401(k), any match, and other retirement investing in this total.</p>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <DollarsInput label="Gross annual salary" value={values.salary} invalid={salary === null} placeholder="e.g. 100,000" onChange={(salary) => save({ salary })} />
                  <NumberInput label="Match up to (% of pay)" value={values.matchCap} invalid={matchCap === null} min={0} max={100} step={0.01} placeholder="e.g. 4" onChange={(matchCap) => save({ matchCap })} />
                </div>
                <p className="text-sm text-ink-2">
                  {calculated && contribution !== null ? <><strong className="font-semibold">{money(contribution)}/mo</strong> total, including {money(calculated.employer)} in employer match{extraInvesting ? ` and ${money(extraInvesting)} in extra investing` : ""}.</>
                    : needsSalary ? "Enter your salary to calculate your contribution and match."
                    : extraInvesting === null ? "Check the amount under Extra investing."
                    : "Check your salary and match settings."}
                </p>
                <p className="text-xs text-ink-3">
                  {annualEmployee === Number(EMPLOYEE_401K_LIMIT_2026) * 100 ? "Uses the 2026 401(k) max before catch-ups. " : ""}
                  {matchRate === 10_000 ? "Assumes a dollar-for-dollar match up to the percentage above." : "Uses the match rate set in More options."}
                </p>
                <Disclosure title={extraInvesting ? "Extra investing" : "Add extra investing"}>
                  <div className="max-w-sm space-y-1">
                    <DollarsInput label="Extra investing per month" value={values.extraInvesting} invalid={extraInvesting === null} placeholder="e.g. 500" onChange={(extraInvesting) => save({ extraInvesting })} />
                    <p className="text-xs text-ink-3">New contributions outside your 401(k), such as to a Roth IRA or brokerage.</p>
                  </div>
                </Disclosure>
              </>
            )}
          </div>

          <Disclosure title="More options">
            <div className="space-y-4">
              <div className="space-y-2">
                <h3 className="text-sm font-semibold">Investment accounts</h3>
                {accounts.length ? (
                  <GroupedFilter noun="investment accounts" groups={accountGroups}
                    items={accounts.map((a) => ({ id: a.id, name: a.name, group: "investment", hint: money(a.balance) }))}
                    excluded={saved.excluded ?? []} onChange={(excluded) => save({ excluded })} />
                ) : <p className="text-sm text-ink-3">No open Investment accounts in Pine. The projection starts at zero.</p>}
              </div>

              {!usesOverride && (
                <div className="space-y-2 border-t border-line pt-3">
                  <h3 className="text-sm font-semibold">Pay and contributions</h3>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <NumberInput label="Salary growth after inflation (%)" value={values.salaryGrowth} invalid={salaryGrowth === null} min={-10} max={10} step={0.01} onChange={(salaryGrowth) => save({ salaryGrowth })} />
                    <NumberInput label="Employer match rate (%)" value={values.matchRate} invalid={matchRate === null} min={0} max={200} step={0.01} onChange={(matchRate) => save({ matchRate })} />
                    <DollarsInput label="Annual employee 401(k) contribution" value={values.annualEmployee} invalid={hasAnnualEmployee && annualEmployee === null} placeholder="Or use % of salary" onChange={(annualEmployee) => save({ annualEmployee })} />
                    {hasAnnualEmployee ? (
                      <button type="button" className="justify-self-start text-sm font-semibold text-brand-strong hover:underline disabled:opacity-50" disabled={demo}
                        onClick={() => save({ annualEmployee: EMPLOYEE_401K_LIMIT_2026 })}>Use 2026 max</button>
                    ) : (
                      <NumberInput label="Salary contributed (%)" value={values.savingsRate} invalid={savingsRate === null} min={0} max={100} step={0.01} placeholder="0" onChange={(savingsRate) => save({ savingsRate })} />
                    )}
                  </div>
                  <p className="text-xs text-ink-3">At 0% growth, pay keeps pace with inflation. A fixed annual 401(k) amount stays flat in today’s dollars; future IRS limits and catch-ups aren’t projected.</p>
                </div>
              )}

              <div className="space-y-2 border-t border-line pt-3">
                <h3 className="text-sm font-semibold">Retirement income</h3>
                <div className="grid gap-3 sm:grid-cols-2">
                  <DollarsInput label="Monthly pension / Social Security" value={values.otherIncome} invalid={otherIncome === null} placeholder="0" onChange={(otherIncome) => save({ otherIncome })} />
                  <NumberInput label="Age that income starts" value={values.benefitAge} invalid={needsBenefitAge && benefitAge === null} min={18} max={MAX_AGE} step={1} placeholder="If applicable" onChange={(benefitAge) => save({ benefitAge })} />
                </div>
              </div>

              <div className="space-y-2 border-t border-line pt-3">
                <h3 className="text-sm font-semibold">Projection assumptions</h3>
                <div className="grid gap-3 sm:grid-cols-2">
                  <NumberInput label="Spending cushion (%)" value={values.cushion} invalid={cushion === null} min={0} max={100} step={1} onChange={(cushion) => save({ cushion })} />
                  <NumberInput label="Age to compare" value={values.compareAge} invalid={compareAge === null} min={age ?? 18} max={MAX_AGE} step={1} placeholder={String(compareDefault)} onChange={(compareAge) => save({ compareAge })} />
                  <NumberInput label="Middle real return (%)" value={values.realReturn} invalid={baseReturn === null} min={-5} max={10} step={0.01} onChange={(realReturn) => save({ realReturn })} />
                  <NumberInput label="Initial withdrawal rate (%)" value={values.withdrawal} invalid={withdrawal === null} min={0.1} max={10} step={0.01} onChange={(withdrawal) => save({ withdrawal })} />
                </div>
              </div>
            </div>
          </Disclosure>
        </DataPanelBody>
      </DataPanel>

      {input && middle && (
        <DataPanel>
          <DataPanelHeader title={`At age ${compareAge}`} icon={<CalendarDays />} actions={<span className="text-xs text-ink-3">Today’s dollars</span>} />
          <div className="grid border-b border-line bg-surface-2 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
            <div className="px-4 py-4 sm:px-5 sm:py-5">
              <p className="text-sm font-medium text-ink-2">Estimated monthly income</p>
              <p className="mt-1 break-words text-4xl font-semibold tracking-tight tabular-nums text-ink">{projectionMoney(middle.monthlyIncome)}</p>
              {!demo && middle.monthlyDifference !== null && <SpendingGoalStatus difference={middle.monthlyDifference} money={projectionMoney} />}
            </div>
            <dl className="flex flex-col justify-center gap-2.5 border-t border-line px-4 py-3 text-sm sm:border-t-0 sm:border-l sm:px-5 sm:py-5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <dt className="text-ink-2">Portfolio balance</dt>
                <dd className="font-semibold tabular-nums">{projectionMoney(middle.portfolio)}</dd>
              </div>
              {input.monthlySpending !== null && (
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <dt className="text-ink-2">Spending goal</dt>
                  <dd className="font-semibold tabular-nums">{projectionMoney(input.monthlySpending)}<span className="font-normal text-ink-3">/mo</span></dd>
                </div>
              )}
              <div>
                <dt className="sr-only">Scenario</dt>
                <dd className="text-xs text-ink-3">Middle scenario · {returnLabel(middle.rate)} real return</dd>
              </div>
            </dl>
          </div>
          <DataPanelBody className="divide-y divide-line pt-0 pb-0">
            <section className="py-3">
              <h3 className="mb-2 text-sm font-semibold text-ink-2">Compare outcomes</h3>
              <div className="grid gap-2 sm:grid-cols-3">
                {scenarios.map((s) => (
                  <dl key={s.label} className={cn("space-y-2 rounded-panel border border-line px-3 py-3", s === middle && "bg-brand-soft")}>
                    <div className="flex items-baseline justify-between gap-2 text-xs">
                      <dt className="font-semibold text-ink-2">{s.label}</dt>
                      <dd className="shrink-0 rounded-full bg-surface px-2 py-0.5 tabular-nums text-ink-2">{returnLabel(s.rate)}</dd>
                    </div>
                    <div>
                      <dt className="sr-only">Monthly income</dt>
                      <dd className="break-words text-xl font-semibold tracking-tight tabular-nums">{projectionMoney(s.monthlyIncome)}<span className="ml-0.5 text-xs font-medium text-ink-3">/mo</span></dd>
                    </div>
                    <div className="flex flex-wrap justify-between gap-x-2 gap-y-1 border-t border-line pt-2 text-xs">
                      <dt className="text-ink-2">Portfolio</dt>
                      <dd className="font-medium tabular-nums">{projectionMoney(s.portfolio)}</dd>
                    </div>
                  </dl>
                ))}
              </div>
              {middle.requiredPortfolio !== null && (
                <div className="mt-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 rounded-panel bg-surface-2 px-3 py-2 text-xs text-ink-2">
                  <span>Portfolio needed at a {returnLabel(input.withdrawalBps)} withdrawal rate</span>
                  <span className="font-semibold tabular-nums text-ink">{projectionMoney(middle.requiredPortfolio)}</span>
                  {middle.bridgeNeeded > 0 && <span className="w-full text-ink-3">Includes {projectionMoney(middle.bridgeNeeded)} for the years before other income starts.</span>}
                </div>
              )}
            </section>
            <section className="py-3">
              <h3 className="mb-1 text-sm font-semibold text-ink-2">What if?</h3>
              <p className="text-xs text-ink-3">Change in portfolio at retirement, using the middle return.</p>
              <dl className="divide-y divide-line text-sm">
                {comparisons.map((s) => (
                  <div key={s.label} className="flex flex-wrap justify-between gap-x-3 py-2">
                    <dt>{s.label}</dt>
                    <dd className="font-semibold tabular-nums">{signed(s.portfolio - middle.portfolio)}</dd>
                  </div>
                ))}
              </dl>
            </section>
          </DataPanelBody>
        </DataPanel>
      )}

      <DataPanel>
        <DataPanelBody className="pt-0">
          <Disclosure title="How it works">
            <div className="space-y-2 text-sm text-ink-2">
              <p>Amounts are in today’s dollars. The middle return defaults to 4% after inflation. The lower and higher cases are two percentage points either side of it.</p>
              <p>Before pension or Social Security starts, the estimate sets aside cash to replace that income. The withdrawal rate applies to the rest of the portfolio.</p>
              <p>The projected retirement age is when the estimate first meets your spending goal. It doesn’t model taxes, market swings, or how long the portfolio will last.</p>
            </div>
          </Disclosure>
        </DataPanelBody>
      </DataPanel>
    </div>
  );
}

function SpendingGoalStatus({ difference, money }: { difference: number; money: (cents: number) => string }) {
  const Icon = difference < 0 ? ArrowDownRight : difference > 0 ? ArrowUpRight : CircleCheck;
  return (
    <span className={cn("mt-2 inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums",
      difference < 0 ? "bg-neg-soft text-neg-soft-ink" : "bg-brand-soft text-brand-soft-ink")}>
      <Icon className="size-3.5 shrink-0" aria-hidden />
      {difference === 0 ? "Meets spending goal" : `${money(Math.abs(difference))}/mo ${difference > 0 ? "above" : "below"} spending goal`}
    </span>
  );
}

function Disclosure({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <details className="group">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold text-ink-2 hover:text-ink [&::-webkit-details-marker]:hidden">
        {title}<ChevronDown className="size-4 shrink-0 text-ink-3 group-open:rotate-180" aria-hidden />
      </summary>
      <div className="pb-1 pt-1">{children}</div>
    </details>
  );
}

type FieldProps = { label: string; value: string; invalid: boolean; onChange: (value: string) => void };

function NumberInput({ label, value, invalid, onChange, min, max, step, placeholder }: FieldProps & { min: number; max: number; step: number; placeholder?: string }) {
  return (
    <label className="space-y-1 text-[13px] font-medium">
      <span className="block text-ink-2">{label}</span>
      <input className={inputClass} type="number" min={min} max={max} step={step} value={value} placeholder={placeholder} aria-invalid={invalid} onChange={(e) => onChange(e.target.value)} />
      {invalid && <span className="block text-xs text-ink-3">Enter {min} to {max}{step === 1 ? " as a whole number" : " (up to two decimals)"}.</span>}
    </label>
  );
}

function DollarsInput({ label, value, invalid, onChange, placeholder, minPositive }: FieldProps & { placeholder: string; minPositive?: boolean }) {
  return (
    <label className="space-y-1 text-[13px] font-medium">
      <span className="block text-ink-2">{label} ($)</span>
      <MoneyInput className={inputClass} inputMode="decimal" value={value} placeholder={placeholder} aria-invalid={invalid} onChange={(e) => onChange(e.target.value)} />
      {invalid && <span className="block text-xs text-ink-3">{minPositive ? "Enter a positive monthly amount up to $10 million." : "Enter an amount from $0 to $10 million."}</span>}
    </label>
  );
}
