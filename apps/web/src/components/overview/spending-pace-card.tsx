// Overview "Spending" card: running total of this month's spending by day, against last month,
// an average of recent months, or the same month last year. Data: getOverview's spendingByDay.
import { useMemo, useState } from "react";
import { ChartLine } from "lucide-react";
import { areaY, defineChart, dot, lineY, ruleY, text } from "@tanstack/charts";
import { crosshair } from "@tanstack/charts/crosshair";
import { decorative } from "@tanstack/charts/mark/decorative";
import { Chart } from "@tanstack/charts/react";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import { tooltip } from "@tanstack/charts/tooltip";
import { addMonths, averageCumulative, cumulativeByDay, daysInMonth, projectMonth, type Month } from "@pine/budget";
import { MoneyChart, useMoney } from "@/components/budget/demo-mode";
import { CHART_TOOLTIP_CLASSES, compact } from "@/components/reports/shared";
import { DataPanel, DataPanelBody, DataPanelHeader } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { money as rawMoney, monthLabel } from "@/lib/money";

const COMPARE = {
  last: "This month vs. last month",
  avg3: "This month vs. 3-month average",
  avg12: "This month vs. 12-month average",
  year: "This month vs. last year",
} as const;
type Compare = keyof typeof COMPARE;
// Shown in the closed selector, which shares the narrow header with the title.
const COMPARE_SHORT: Record<Compare, string> = {
  last: "vs. last month",
  avg3: "vs. 3-mo avg",
  avg12: "vs. 12-mo avg",
  year: "vs. last year",
};

const THIS = "var(--accent)";
const OTHER = "color-mix(in srgb, var(--ink-3) 45%, #8192aa)";

export function SpendingPaceCard({ byDay, month, today }: { byDay: Record<string, number>; month: Month; today: string }) {
  const money = useMoney();
  const [compare, setCompare] = useState<Compare>("last");

  const { current, other, otherLabel } = useMemo(() => {
    const current = cumulativeByDay(byDay, month, today);
    const months = (n: number) => Array.from({ length: n }, (_, i) => addMonths(month, -(i + 1)));
    const cum = (m: Month) => cumulativeByDay(byDay, m);
    const days = daysInMonth(month);
    if (compare === "last") {
      const m = addMonths(month, -1);
      return { current, other: cum(m), otherLabel: monthLabel(m).split(" ")[0]! };
    }
    if (compare === "year") {
      const m = addMonths(month, -12);
      return { current, other: cum(m), otherLabel: monthLabel(m) };
    }
    const n = compare === "avg3" ? 3 : 12;
    return { current, other: averageCumulative(months(n).map(cum), days), otherLabel: `${n}-month average` };
  }, [byDay, month, today, compare]);

  const spent = current.at(-1) ?? 0;
  const day = current.length;
  // Compare at the same day of the month (or the other month's last day, if it was shorter).
  const otherAtDay = other[Math.min(day, other.length) - 1] ?? 0;
  const diff = spent - otherAtDay;
  const versus = compare === "avg3" || compare === "avg12" ? `the ${otherLabel}` : otherLabel;
  // Rest of the month, assuming it goes like the comparison month did from today on.
  const projected = useMemo(() => projectMonth(current, other, daysInMonth(month)), [current, other, month]);
  const projectedTotal = projected.at(-1);
  const otherTotal = other.at(-1) ?? 0;

  return (
    <DataPanel className="overflow-hidden">
      <DataPanelHeader title="Spending" icon={<ChartLine />} actions={
        <Select value={compare} onValueChange={(v) => setCompare(v as Compare)}>
          <SelectTrigger size="sm" aria-label="Spending comparison" className="shrink-0 whitespace-nowrap rounded-full text-[13px]">
            <SelectValue>{COMPARE_SHORT[compare]}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {(Object.keys(COMPARE) as Compare[]).map((k) => (
              <SelectItem key={k} value={k}>
                {COMPARE[k]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      } />
      <DataPanelBody className="pb-3">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5">
          <p className="flex items-baseline gap-2 text-[12px] text-ink-3">
            <span className="text-[24px] font-semibold tracking-tight tabular-nums text-ink">{money(spent)}</span>
            month to date
          </p>
          <p className="text-[13px] tabular-nums text-ink-2">
            {diff === 0 ? (
              <>Same as {versus} by day {day}.</>
            ) : (
              <>
                <span className={diff > 0 ? "font-semibold text-neg-soft-ink" : "font-semibold text-brand-strong"}>
                  {money(Math.abs(diff))} {diff > 0 ? "more" : "less"}
                </span>{" "}
                than {versus} by day {day}.
              </>
            )}
          </p>
          {projectedTotal !== undefined && (
            <p className="w-full text-[13px] tabular-nums text-ink-2">
              On pace for <span className="font-semibold text-ink">{money(projectedTotal)}</span> this month
              {otherTotal > 0 && (
                <span className="text-ink-3">
                  {" "}
                  ({versus} ended at {money(otherTotal)})
                </span>
              )}
              .
            </p>
          )}
        </div>
        <MoneyChart>
          <PaceChart current={current} other={other} otherLabel={otherLabel} projected={projected} />
        </MoneyChart>
        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[12px] text-ink-2">
          <span className="flex items-center gap-1.5">
            <span className="h-0.5 w-4 rounded-full" style={{ background: THIS }} />
            This month
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-0.5 w-4 rounded-full" style={{ background: OTHER }} />
            {otherLabel}
          </span>
          {projected.length > 0 && (
            <span className="flex items-center gap-1.5">
              <span className="w-4 border-t-2 border-dashed" style={{ borderColor: THIS, opacity: 0.6 }} />
              Projected
            </span>
          )}
        </div>
      </DataPanelBody>
    </DataPanel>
  );
}

function PaceChart({ current, other, otherLabel, projected }: { current: number[]; other: number[]; otherLabel: string; projected: number[] }) {
  const definition = useMemo(() => {
    const toRows = (vals: number[]) => vals.map((v, i) => ({ day: i + 1, value: v / 100 }));
    const now = toRows(current);
    const then = toRows(other);
    const last = now.slice(-1);
    // Index 0 of `projected` is today.
    const proj = projected.map((v, i) => ({ day: current.length + i, value: v / 100 }));
    const days = Math.max(current.length, other.length, current.length + projected.length - 1, 28);
    const byDay = (rows: typeof now, d: number) => rows[Math.min(d, rows.length) - 1]?.value;

    // An SVG gradient needs a nonzero bounding box; keep a solid stroke for flat series.
    const stroke = (values: number[], gradient: string, fallback: string) =>
      values.some((value) => value !== values[0]) ? `url(#${gradient})` : fallback;

    return defineChart({
      theme: { grid: "var(--line)" },
      gradients: [
        {
          id: "spending-fill",
          x1: 0, x2: 0, y1: 0, y2: 1,
          stops: [
            { offset: 0, color: THIS, opacity: 0.21 },
            { offset: 0.55, color: THIS, opacity: 0.045 },
            { offset: 1, color: THIS, opacity: 0 },
          ],
        },
        {
          id: "spending-line",
          x1: 0, x2: 1, y1: 0, y2: 0,
          stops: [{ offset: 0, color: THIS, opacity: 0.78 }, { offset: 1, color: THIS }],
        },
        {
          id: "comparison-line",
          x1: 0, x2: 1, y1: 0, y2: 0,
          stops: [{ offset: 0, color: OTHER, opacity: 0.5 }, { offset: 1, color: OTHER }],
        },
      ],
      marks: [
        crosshair({ x: true, y: false }),
        decorative(ruleY([0], { stroke: "currentColor", strokeOpacity: 0.25 })),
        decorative(areaY(now, { x: "day", y1: 0, y2: "value", fill: "url(#spending-fill)", fillOpacity: 1 })),
        lineY(then, { id: "other", x: "day", y: "value", stroke: stroke(other, "comparison-line", OTHER), strokeWidth: 1.5 }),
        decorative(lineY(proj, { x: "day", y: "value", stroke: THIS, strokeOpacity: 0.6, strokeWidth: 1.5, strokeDasharray: "3 4" })),
        lineY(now, { id: "now", x: "day", y: "value", stroke: stroke(current, "spending-line", THIS), strokeWidth: 2.25 }),
        decorative(dot(last, { x: "day", y: "value", r: 3.5, fill: "var(--surface)", stroke: THIS, strokeWidth: 1.5 })),
        decorative(
          text(last, {
            x: "day",
            y: "value",
            text: (d) => rawMoney(Math.round(d.value * 100)),
            dy: -14,
            anchor: last[0] && last[0].day > days * 0.8 ? "end" : "middle",
            fill: "var(--accent-strong)",
            fontSize: 12,
            fontWeight: 600,
          }),
        ),
      ],
      scales: {
        x: {
          scale: scaleLinear().domain([1, days]),
          axis: { ticks: { count: 8, format: (d: number) => (Number.isInteger(d) ? `Day ${d}` : "") } },
        },
        y: { scale: scaleLinear, nice: true, grid: true, axis: { ticks: { count: 5, format: (v: number) => compact(v * 100) } } },
      },
      focus: "group-x",
      maxFocusDistance: Number.POSITIVE_INFINITY,
      focusRing: false,
      tooltip: {
        use: tooltip,
        content: (pts) => {
          const d = Number(pts[0]?.xValue);
          if (!Number.isFinite(d)) return { rows: [] };
          const a = byDay(now, d);
          const b = byDay(then, d);
          const cents = (v: number) => rawMoney(Math.round(v * 100));
          return {
            title: `Day ${d}`,
            rows: [
              ...(d <= now.length && a !== undefined ? [{ label: "This month", value: cents(a), color: THIS }] : []),
              ...(b !== undefined ? [{ label: otherLabel, value: cents(b), color: OTHER }] : []),
              ...(d <= now.length && a !== undefined && b !== undefined ? [{ label: "Difference", value: `${a >= b ? "+" : "−"}${cents(Math.abs(a - b))}` }] : []),
              ...(d > now.length && proj[d - now.length] ? [{ label: "Projected", value: cents(proj[d - now.length]!.value), color: THIS }] : []),
            ],
          };
        },
      },
    });
  }, [current, other, otherLabel, projected]);

  return (
    <div className={`mt-2 bg-surface pt-2 text-ink-3 ${CHART_TOOLTIP_CLASSES}`}>
      <Chart definition={definition} height={216} initialWidth={800} ariaLabel="Spending so far this month by day" />
    </div>
  );
}
