// Background decoration behind the Plan header: this month's spending so far, day by day, as a
// gray line with a fading fill, and last month as a faint line behind it. Not interactive.
// Data: getMonthSpendingAction (spending per date, refunds subtract).
import { useId, useMemo } from "react";
import { areaY, defineChart, lineY, type ChartCurve } from "@tanstack/charts";
import { decorative } from "@tanstack/charts/mark/decorative";
import { Chart } from "@tanstack/charts/react";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import { addMonths, cumulativeByDay, daysInMonth, projectMonth, type Month } from "@pine/budget";
import { useDemoMode, useMoney } from "@/components/budget/demo-mode";
import { monthLabel, todayISO } from "@/lib/money";
import { cn } from "@/lib/utils";

type Pt = readonly [number, number];

/**
 * Monotone cubic path (Fritsch–Carlson): smooth, never overshoots, so a flat stretch stays flat
 * and the running total never dips. Small enough not to pull in d3-shape for one decoration.
 */
function monotonePath(pts: readonly Pt[], move = true): string {
  if (pts.length === 0) return "";
  if (pts.length === 1) return `${move ? "M" : "L"}${pts[0]![0]},${pts[0]![1]}`;
  const n = pts.length;
  const dx = (i: number) => pts[i + 1]![0] - pts[i]![0];
  const slope = (i: number) => (dx(i) === 0 ? 0 : (pts[i + 1]![1] - pts[i]![1]) / dx(i));
  const m: number[] = [];
  for (let i = 0; i < n; i++) {
    if (i === 0) m.push(slope(0));
    else if (i === n - 1) m.push(slope(n - 2));
    else {
      const a = slope(i - 1);
      const b = slope(i);
      m.push(a * b <= 0 ? 0 : 2 / (1 / a + 1 / b)); // harmonic mean of the neighbouring slopes
    }
  }
  let d = `${move ? "M" : "L"}${pts[0]![0]},${pts[0]![1]}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx(i) / 3;
    const [x0, y0] = pts[i]!;
    const [x1, y1] = pts[i + 1]!;
    d += `C${x0 + h},${y0 + m[i]! * h},${x1 - h},${y1 - m[i + 1]! * h},${x1},${y1}`;
  }
  return d;
}

const smooth: ChartCurve = {
  line: (pts) => monotonePath(pts),
  area: (top, bottom) => `${monotonePath(top)}${monotonePath([...bottom].reverse(), false)}Z`,
};

export function MonthSpendingBackdrop({
  byDay,
  month,
  height,
  className,
}: {
  byDay: Record<string, number>;
  month: Month;
  height: number;
  className?: string;
}) {
  const demo = useDemoMode();
  const gid = useId().replace(/:/g, "");

  const definition = useMemo(() => {
    const today = todayISO();
    // Future months have no days yet; the current month stops at today.
    const current = month > today.slice(0, 7) ? [] : cumulativeByDay(byDay, month, today);
    const previous = cumulativeByDay(byDay, addMonths(month, -1));
    const rows = (vals: number[]) => vals.map((v, i) => ({ day: i + 1, value: v / 100 }));
    const now = rows(current);
    const then = rows(previous);
    // Projection for the rest of the current month: today's total plus what last month spent
    // from the same day to its end. Starts at today's point so the dashed line joins the solid one.
    const days = daysInMonth(month);
    const projected = projectMonth(current, previous, days).map((v, i) => ({ day: now.length + i, value: v / 100 }));
    const top = Math.max(1, ...now.map((r) => r.value), ...then.map((r) => r.value), ...projected.map((r) => r.value));

    return defineChart({
      gradients: [
        {
          id: `${gid}-fill`,
          x1: 0,
          x2: 0,
          y1: 0,
          y2: 1,
          stops: [
            { offset: 0, color: "currentColor", opacity: 0.2 },
            { offset: 1, color: "currentColor", opacity: 0 },
          ],
        },
        {
          id: `${gid}-proj`,
          x1: 0,
          x2: 0,
          y1: 0,
          y2: 1,
          stops: [
            { offset: 0, color: "currentColor", opacity: 0.08 },
            { offset: 1, color: "currentColor", opacity: 0 },
          ],
        },
      ],
      margin: { top: 8, right: 0, bottom: 0, left: 0 },
      marks: [
        decorative(lineY(then, { x: "day", y: "value", stroke: "currentColor", strokeOpacity: 0.12, strokeWidth: 1.5, curve: smooth })),
        decorative(areaY(now, { x: "day", y1: 0, y2: "value", fill: `url(#${gid}-fill)`, fillOpacity: 1, curve: smooth })),
        decorative(areaY(projected, { x: "day", y1: 0, y2: "value", fill: `url(#${gid}-proj)`, fillOpacity: 1, curve: smooth })),
        decorative(
          lineY(projected, { x: "day", y: "value", stroke: "currentColor", strokeOpacity: 0.35, strokeWidth: 1.5, strokeDasharray: "2 4", curve: smooth }),
        ),
        decorative(lineY(now, { x: "day", y: "value", stroke: "currentColor", strokeOpacity: 0.5, strokeWidth: 1.5, curve: smooth })),
      ],
      scales: {
        x: { scale: scaleLinear().domain([1, Math.max(days, previous.length)]), axis: false },
        // Headroom so the line peaks below the top edge instead of touching it.
        y: { scale: scaleLinear().domain([0, top * 1.15]), axis: false },
      },
    });
  }, [byDay, month, gid]);

  if (demo) return null;
  return (
    <div aria-hidden className={cn("pointer-events-none select-none text-neutral-400", className)}>
      <Chart definition={definition} height={height} initialWidth={1000} ariaLabel="" />
    </div>
  );
}

/**
 * One quiet line for the header corner: spending so far and the difference from last month at the
 * same day. Past months compare full months. Future months get an invisible placeholder of the same
 * height so the month picker above doesn't move.
 */
export function SpendingVsLastMonth({ byDay, month, className }: { byDay: Record<string, number>; month: Month; className?: string }) {
  const money = useMoney();
  const today = todayISO();
  const pill = "inline-flex items-baseline gap-x-3 rounded-full bg-surface-3/80 px-2.5 py-0.5 text-[12px] text-ink-3 backdrop-blur-sm";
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
