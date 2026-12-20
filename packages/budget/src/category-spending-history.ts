import type { BudgetResult } from "./engine";
import { addMonths, type Month } from "./months";

export interface CategorySpendingHistory {
  lastMonth: Month;
  lastSpent: number;
  recent: { months: number; average: number };
  longer: { months: number; average: number; total: number };
}

/** Previous budget months only, using the same net activity shown on the Plan. */
export function categorySpendingHistory(
  result: BudgetResult,
  categoryId: string,
  before: Month,
): CategorySpendingHistory | null {
  const lastMonth = addMonths(before, -1);
  const recentStart = addMonths(before, -3);
  const longerStart = addMonths(before, -12);
  let started = false;
  let lastSpent = 0;
  let recentTotal = 0;
  let recentMonths = 0;
  let longerTotal = 0;
  let longerMonths = 0;

  // The engine emits consecutive months in order, including months with no spending.
  for (const [month, resultMonth] of result.months) {
    if (month >= before) break;
    const category = resultMonth.categories.get(categoryId);
    const spent = category?.activity ? -category.activity : 0;
    if (!started && (spent !== 0 || category?.assigned)) started = true;
    if (!started || month < longerStart) continue;
    longerTotal += spent;
    longerMonths++;
    if (month >= recentStart) {
      recentTotal += spent;
      recentMonths++;
    }
    if (month === lastMonth) lastSpent = spent;
  }

  if (!recentMonths) return null;
  return {
    lastMonth,
    lastSpent,
    recent: { months: recentMonths, average: Math.round(recentTotal / recentMonths) },
    longer: { months: longerMonths, average: Math.round(longerTotal / longerMonths), total: longerTotal },
  };
}
