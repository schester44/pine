// Plan header: this month's spending so far against last month.
// Data: getMonthSpendingAction (spending per date, refunds subtract).
import { addMonths, cumulativeByDay, type Month } from "@pine/budget";
import { useMoney } from "@/components/budget/demo-mode";
import { monthLabel, todayISO } from "@/lib/money";
import { cn } from "@/lib/utils";

/**
 * One quiet line for the header corner: spending so far and the difference from last month at the
 * same day. Past months compare full months. Future months get an invisible placeholder of the same
 * height so the month picker above doesn't move.
 */
export function SpendingVsLastMonth({ byDay, month, className }: { byDay: Record<string, number>; month: Month; className?: string }) {
  const money = useMoney();
  const today = todayISO();
  const pill = "inline-flex items-baseline gap-x-3 whitespace-nowrap rounded-full bg-surface-3/80 px-2.5 py-0.5 text-[12px] text-ink-3";
  if (month > today.slice(0, 7)) {
    return (
      <div aria-hidden className={cn(pill, "invisible", className)}>
        <span>Spent</span>
      </div>
    );
  }
  const current = cumulativeByDay(byDay, month, today);
  const previous = cumulativeByDay(byDay, addMonths(month, -1));
  const spent = current.at(-1) ?? 0;
  const before = previous[Math.min(current.length, previous.length) - 1] ?? 0;
  const diff = spent - before;
  const prev = monthLabel(addMonths(month, -1)).slice(0, 3);
  return (
    <div
      className={cn(pill, className)}
    >
      <span>
        Spent <span className="font-semibold tabular-nums text-ink-2">{money(spent)}</span>
      </span>
      {previous.length > 0 && (
        <span>
          vs. {prev}{" "}
          <span className="font-semibold tabular-nums text-ink-2">
            {diff > 0 ? "+" : diff < 0 ? "−" : ""}
            {money(Math.abs(diff))}
          </span>
        </span>
      )}
    </div>
  );
}
