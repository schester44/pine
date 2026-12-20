// Net Worth chart on TanStack Charts: debt and asset bars side by side per month, net worth line
// with dots on top. Hover shows the month's assets, debts and net worth.
import { useMemo } from "react";
import { barY, defineChart, group, lineY, ruleY } from "@tanstack/charts";
import { crosshair } from "@tanstack/charts/crosshair";
import { Chart } from "@tanstack/charts/react";
import { scaleBand } from "@tanstack/charts/scales/band";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import { scaleOrdinal } from "@tanstack/charts/scales/ordinal";
import { tooltip } from "@tanstack/charts/tooltip";
import type { NetWorthPoint } from "@pine/budget";
import { CHART_TOOLTIP_CLASSES, compact, shortMonth } from "@/components/reports/shared";
import { money, monthLabel } from "@/lib/money";

const SERIES = { debts: "Debts", assets: "Assets" } as const;

export function NetWorthChart({ points }: { points: NetWorthPoint[] }) {
  const definition = useMemo(() => {
    // Bars in dollars; debts drawn upward (as magnitudes), like YNAB.
    const bars = points.flatMap((p) => [
      { month: p.month, series: "debts" as const, value: -p.debts / 100 },
      { month: p.month, series: "assets" as const, value: p.assets / 100 },
    ]);
    const line = points.map((p) => ({ month: p.month, value: p.netWorth / 100 }));
    const byMonth = new Map(points.map((p) => [p.month, p]));
    const every = Math.ceil(points.length / 12);
    const labeled = new Set(points.filter((_, i) => (points.length - 1 - i) % every === 0).map((p) => p.month));

    return defineChart({
      marks: [
        crosshair({ x: { band: { fillOpacity: 0.06 } }, y: false }),
        ruleY([0], { stroke: "currentColor", strokeOpacity: 0.35 }),
        barY(bars, {
          id: "bars",
          x: "month",
          y: "value",
          color: "series",
          layout: group({ padding: 0.12 }),
          maxThickness: 18,
          radius: 2,
        }),
        lineY(line, {
          id: "net",
          x: "month",
          y: "value",
          stroke: "var(--ink)",
          strokeWidth: 2,
          points: true,
        }),
      ],
      scales: {
        x: {
          scale: () => scaleBand<string>().padding(0.25),
          axis: { ticks: { format: (m: string) => (labeled.has(m) ? shortMonth(m) : "") } },
        },
        y: { scale: scaleLinear, nice: true, grid: true, axis: { ticks: { format: (v: number) => compact(v * 100) } } },
      },
      color: {
        scale: scaleOrdinal<string, string>().domain(["debts", "assets"]).range(["var(--neg)", "var(--accent)"]),
      },
      focus: "group-x",
      maxFocusDistance: Number.POSITIVE_INFINITY,
      focusRing: false,
      tooltip: {
        use: tooltip,
        anchor: "group-center",
        placement: ["right", "left", "top"],
        content: (pts) => {
          const p = byMonth.get(String(pts[0]?.xValue ?? ""));
          if (!p) return { rows: [] };
          return {
            title: monthLabel(p.month),
            rows: [
              { label: SERIES.assets, value: money(p.assets), color: "var(--accent)" },
              { label: SERIES.debts, value: money(p.debts), color: "var(--neg)" },
              { label: "Net Worth", value: money(p.netWorth), active: true },
            ],
          };
        },
      },
    });
  }, [points]);

  return (
    <div className={`mt-6 text-ink-3 ${CHART_TOOLTIP_CLASSES}`}>
      <Chart definition={definition} height={380} initialWidth={1000} ariaLabel="Net worth by month" />
    </div>
  );
}
