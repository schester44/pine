export const DEFAULT_EMERGENCY_GOAL_MONTHS = 3;
export const MAX_EMERGENCY_GOAL_MONTHS = 36;

export function isEmergencyGoalMonths(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_EMERGENCY_GOAL_MONTHS;
}

export interface EmergencyFundSettings {
  reserveIds: string[];
  essentialIds: string[];
  monthlyOverride: number | null;
  goalMonths: number;
}

/** Available and spent are cents; spending is a total over the same completed months for all categories. */
export function emergencyFundRunway(
  categories: Array<{ id: string; available: number; spent: number }>,
  historyMonths: number,
  settings: Partial<EmergencyFundSettings>,
) {
  const reserveIds = new Set(settings.reserveIds);
  const essentialIds = new Set(settings.essentialIds);
  const reserveCategories = categories.filter((c) => reserveIds.has(c.id));
  const essentials = categories.filter((c) => essentialIds.has(c.id));
  const reserve = Math.max(0, reserveCategories.reduce((total, c) => total + c.available, 0));
  const estimatedMonthly = historyMonths > 0 && essentials.length > 0
    ? Math.max(0, Math.round(essentials.reduce((total, c) => total + c.spent, 0) / historyMonths))
    : null;
  const override = settings.monthlyOverride;
  const hasOverride = typeof override === "number" && Number.isSafeInteger(override) && override > 0;
  const monthly = hasOverride ? override : estimatedMonthly;
  const months = reserveCategories.length > 0 && monthly !== null && monthly > 0 ? reserve / monthly : null;
  const goalMonths = isEmergencyGoalMonths(settings.goalMonths) ? settings.goalMonths : DEFAULT_EMERGENCY_GOAL_MONTHS;
  const goalAmount = months !== null && monthly !== null ? goalMonths * monthly : null;
  const goal = goalAmount !== null && Number.isSafeInteger(goalAmount) ? {
    remaining: Math.max(0, goalAmount - reserve),
    surplus: Math.max(0, reserve - goalAmount),
    progress: Math.min(1, reserve / goalAmount),
  } : null;
  return {
    reserve,
    reserveCount: reserveCategories.length,
    essentialCount: essentials.length,
    estimatedMonthly,
    monthly,
    hasOverride,
    months,
    goalMonths,
    goal,
  };
}
