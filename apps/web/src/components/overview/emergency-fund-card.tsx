import { useState } from "react";
import { CircleCheck, Shield } from "lucide-react";
import { DEFAULT_EMERGENCY_GOAL_MONTHS, emergencyFundRunway, isEmergencyGoalMonths, MAX_EMERGENCY_GOAL_MONTHS, type EmergencyFundSettings } from "@pine/budget";
import { MoneyInput, useDemoMode, useMoney } from "@/components/budget/demo-mode";
import { useSavedFilters } from "@/components/reports/shared";
import { Button } from "@/components/ui/button";
import { DataPanel, DataPanelBody, DataPanelHeader } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { centsToInput, parseMoney } from "@/lib/money";

type Category = { id: string; name: string; hidden: boolean; available: number; spent: number };
type Group = { id: string; name: string; categories: Category[] };
type Data = { historyMonths: number; groups: Group[] };

const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
const dollarsInput = "h-9 w-full rounded-md border border-line bg-surface px-3 text-sm outline-none focus:border-brand";

export function EmergencyFundCard({ budgetId, data }: { budgetId: string; data: Data }) {
  const [saved, save] = useSavedFilters<EmergencyFundSettings>(`pine:emergency-fund:${budgetId}`);
  const [open, setOpen] = useState(false);
  const money = useMoney();
  const demo = useDemoMode();
  const categories = data.groups.flatMap((g) => g.categories);
  const result = emergencyFundRunway(categories, data.historyMonths, saved);
  const configured = result.reserveCount > 0 || result.essentialCount > 0 || result.hasOverride;
  const displayedMonths = result.months === null ? null : Math.floor(result.months * 10) / 10;
  const goal = result.goal;
  const firstMonthGap = result.monthly !== null && result.reserve < result.monthly && result.goalMonths > 1
    ? result.monthly - result.reserve : null;
  const spendSource = result.hasOverride ? "Custom amount" : data.historyMonths > 0 && result.essentialCount > 0
    ? `${data.historyMonths}-month average` : null;

  return (
    <DataPanel>
      <Dialog open={open} onOpenChange={setOpen}>
        <DataPanelHeader title="Emergency fund runway" icon={<Shield />} actions={
          <DialogTrigger asChild>
            <Button variant="outline" size="sm">{configured ? "Edit" : "Set up"}</Button>
          </DialogTrigger>
        } />
        {open && (
          <EmergencyFundSettingsDialog data={data} saved={saved} onSave={(value) => { save(value); setOpen(false); }} />
        )}
      </Dialog>
      <DataPanelBody>
        {!configured ? (
          <p className="text-sm text-ink-2">Choose which categories hold your emergency savings and which bills you'd keep paying.</p>
        ) : (
          <>
            {!demo && displayedMonths !== null && (
              <p className="mb-3 text-2xl font-semibold tracking-tight tabular-nums text-ink">
                {displayedMonths === 0 && result.reserve > 0 ? "<0.1" : number.format(displayedMonths)} {displayedMonths === 1 ? "month" : "months"}
              </p>
            )}
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-ink-2">Available reserve</dt>
                <dd className="font-semibold tabular-nums">{result.reserveCount ? money(result.reserve) : "—"}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-ink-2">Monthly essentials{spendSource && <span className="block text-xs text-ink-3">{spendSource}</span>}</dt>
                <dd className="font-semibold tabular-nums">{result.monthly !== null ? money(result.monthly) : "—"}</dd>
              </div>
            </dl>
            {!demo && goal && (
              <div className="mt-4 space-y-2 border-t border-line pt-3 text-sm">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-medium text-ink">{result.goalMonths}-month goal</span>
                  {goal.remaining === 0 ? (
                    <span className="inline-flex items-center gap-1 font-medium text-brand-strong"><CircleCheck className="size-4" aria-hidden /> Goal met</span>
                  ) : <span className="font-semibold tabular-nums">{money(goal.remaining)} to go</span>}
                </div>
                <div role="progressbar" aria-label="Emergency fund goal" aria-valuenow={Math.floor(goal.progress * 100)} className="h-1.5 overflow-hidden rounded-full bg-surface-3">
                  <div className="h-full rounded-full bg-brand" style={{ width: `${goal.progress * 100}%` }} />
                </div>
                {goal.remaining === 0 ? (
                  <p className="text-xs text-ink-2">
                    {goal.surplus > 0
                      ? `At this spending estimate, you have ${money(goal.surplus)} beyond your goal.`
                      : "Your reserve covers your goal at this spending estimate."}
                  </p>
                ) : firstMonthGap !== null && (
                  <p className="text-xs text-ink-2">Start with one month of essentials: {money(firstMonthGap)} to go.</p>
                )}
              </div>
            )}
            {result.months === null && (
              <p className="mt-3 text-xs text-ink-3">
                {!result.reserveCount ? "Select at least one reserve category." : !result.essentialCount
                  ? "Select essential expenses or enter a monthly amount."
                  : "No positive spending average yet. Enter a monthly amount to estimate runway."}
              </p>
            )}
          </>
        )}
      </DataPanelBody>
    </DataPanel>
  );
}

function EmergencyFundSettingsDialog({ data, saved, onSave }: {
  data: Data;
  saved: Partial<EmergencyFundSettings>;
  onSave: (value: EmergencyFundSettings) => void;
}) {
  const money = useMoney();
  const [reserveIds, setReserveIds] = useState(new Set(saved.reserveIds));
  const [essentialIds, setEssentialIds] = useState(new Set(saved.essentialIds));
  const [override, setOverride] = useState(saved.monthlyOverride ? centsToInput(saved.monthlyOverride) : "");
  const [query, setQuery] = useState("");
  const [goal, setGoal] = useState(String(isEmergencyGoalMonths(saved.goalMonths) ? saved.goalMonths : DEFAULT_EMERGENCY_GOAL_MONTHS));
  const goalMonths = Number(goal);
  const invalidGoal = !isEmergencyGoalMonths(goalMonths);
  const monthlyOverride = override.trim() ? parseMoney(override) : null;
  const invalid = !!override.trim() && (monthlyOverride === null || !Number.isSafeInteger(monthlyOverride) || monthlyOverride <= 0);
  const search = query.trim().toLowerCase();
  const all = data.groups.flatMap((g) => g.categories);
  const shown = data.groups.map((g) => ({
    ...g,
    categories: g.categories.filter((c) => !search || `${g.name} ${c.name}`.toLowerCase().includes(search)),
  })).filter((g) => g.categories.length > 0);
  const reserves = all.filter((c) => reserveIds.has(c.id)).map((c) => c.id);
  const essentials = all.filter((c) => essentialIds.has(c.id)).map((c) => c.id);
  const estimate = emergencyFundRunway(all, data.historyMonths, { essentialIds: essentials }).estimatedMonthly;

  return (
    <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle>Emergency fund runway</DialogTitle>
        <DialogDescription>Choose what counts as your reserve and what you'd need to spend each month.</DialogDescription>
      </DialogHeader>
      <form className="space-y-4" onSubmit={(e) => {
        e.preventDefault();
        if (!invalid && !invalidGoal) onSave({ reserveIds: reserves, essentialIds: essentials, monthlyOverride, goalMonths });
      }}>
        <input className={dollarsInput} aria-label="Search categories" placeholder="Search categories" value={query} onChange={(e) => setQuery(e.target.value)} />
        <div className="grid gap-3 sm:grid-cols-2">
          <CategoryChecklist title="Reserve categories" count={reserves.length} groups={shown} selected={reserveIds} onChange={setReserveIds}
            value={(c) => money(c.available)} />
          <CategoryChecklist title="Essential expenses" count={essentials.length} groups={shown} selected={essentialIds} onChange={setEssentialIds}
            value={(c) => data.historyMonths > 0 ? `${money(Math.round(c.spent / data.historyMonths))}/mo` : ""} />
        </div>
        <div className="space-y-1.5">
          <label className="text-sm font-medium" htmlFor="emergency-monthly-override">Monthly essentials override (optional)</label>
          <MoneyInput id="emergency-monthly-override" className={dollarsInput} inputMode="decimal" value={override}
            onChange={(e) => setOverride(e.target.value)} aria-invalid={invalid} aria-describedby="emergency-monthly-help" />
          <p id="emergency-monthly-help" className={`text-xs ${invalid ? "text-neg-soft-ink" : "text-ink-3"}`}>
            {invalid ? "Enter an amount greater than zero, or leave it blank."
              : estimate !== null ? `Leave blank to use ${money(estimate)}/mo from ${data.historyMonths} completed months.`
                : "Enter your expected monthly cost, or select categories to estimate it from past spending."}
          </p>
        </div>
        <div className="space-y-1.5">
          <label className="block text-sm font-medium" htmlFor="emergency-goal">Runway goal (months)</label>
          <input id="emergency-goal" type="number" min={1} max={MAX_EMERGENCY_GOAL_MONTHS} step={1} required className={`${dollarsInput} max-w-24`}
            value={goal} onChange={(e) => setGoal(e.target.value)} aria-invalid={invalidGoal} aria-describedby="emergency-goal-help" />
          <p id="emergency-goal-help" className="text-xs text-ink-3">
            Three months is a starting point. Consider a longer runway if your income varies or would take time to replace.
          </p>
        </div>
        <DialogFooter>
          <DialogClose asChild><Button type="button" variant="outline">Cancel</Button></DialogClose>
          <Button type="submit" disabled={invalid || invalidGoal}>Save</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

function CategoryChecklist({ title, count, groups, selected, onChange, value }: {
  title: string;
  count: number;
  groups: Group[];
  selected: Set<string>;
  onChange: (selected: Set<string>) => void;
  value: (category: Category) => string;
}) {
  return (
    <fieldset className="min-w-0 rounded-lg border border-line px-2 pb-2">
      <legend className="px-1 text-sm font-semibold">{title} <span className="font-normal text-ink-3">({count})</span></legend>
      <div className="max-h-56 overflow-y-auto">
        {!groups.length && <p className="p-2 text-sm text-ink-3">No matching categories.</p>}
        {groups.map((g) => (
          <div key={g.id}>
            <p className="px-2 pt-2 text-[11px] font-semibold uppercase text-ink-3">{g.name}</p>
            {g.categories.map((c) => (
              <label key={c.id} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-surface-2">
                <input type="checkbox" className="size-4 shrink-0 accent-[var(--accent)]" checked={selected.has(c.id)} onChange={(e) => {
                  const next = new Set(selected);
                  if (e.target.checked) next.add(c.id);
                  else next.delete(c.id);
                  onChange(next);
                }} />
                <span className="min-w-0 flex-1">{c.name}{c.hidden && <span className="text-xs text-ink-3"> (hidden)</span>}</span>
                <span className="shrink-0 text-xs tabular-nums text-ink-3">{value(c)}</span>
              </label>
            ))}
          </div>
        ))}
      </div>
    </fieldset>
  );
}
