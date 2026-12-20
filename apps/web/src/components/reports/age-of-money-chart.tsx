// Age of Money chart on TanStack Charts: filled area with a line and dots, one point per month.
// Months before there were 10 outflows have no value and are left as a gap.
import { useMemo } from "react";
import { areaY, defineChart, lineY } from "@tanstack/charts";
import { crosshair } from "@tanstack/charts/crosshair";
import { Chart } from "@tanstack/charts/react";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import { scalePoint } from "@tanstack/charts/scales/point";
import { tooltip } from "@tanstack/charts/tooltip";
import { CHART_TOOLTIP_CLASSES, shortMonth } from "@/components/reports/shared";
import { monthLabel } from "@/lib/money";

const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;

export function AgeOfMoneyChart({ points }: { points: Array<{ month: string; days: number | null }> }) {
  const definition = useMemo(() => {
    const top = Math.max(30, ...points.map((p) => p.days ?? 0));
    const step = top <= 60 ? 15 : top <= 120 ? 30 : top <= 360 ? 60 : 120;
    const every = Math.ceil(points.length / 12);
    const labeled = new Set(points.filter((_, i) => (points.length - 1 - i) % every === 0).map((p) => p.month));
    return defineChart({
      marks: [
        crosshair({ x: true, y: false }),
        areaY(points, { x: "month", y: "days", fill: "var(--accent)", fillOpacity: 0.25 }),
        lineY(points, {
          id: "aom",
          x: "month",
          y: "days",
          stroke: "var(--accent-strong)",
          strokeWidth: 2.5,
          points: true,
        }),
      ],
      scales: {
        x: {
          scale: () => scalePoint<string>().padding(0.3),
          axis: { ticks: { format: (m: string) => (labeled.has(m) ? shortMonth(m) : "") } },
        },
        y: {
          scale: scaleLinear().domain([0, Math.ceil(top / step) * step]),
          grid: true,
          axis: { ticks: { count: Math.ceil(top / step) + 1, format: (v: number) => days(v) } },
        },
      },
      focus: "nearest-x",
      maxFocusDistance: Number.POSITIVE_INFINITY,
      tooltip: {
        use: tooltip,
        content: (pts) => {
          const p = pts.find((x) => x.markId === "aom") ?? pts[0];
          const d = p?.datum as { month: string; days: number | null } | undefined;
          if (!d) return { rows: [] };
          return { title: monthLabel(d.month), rows: [{ label: "Age of Money", value: d.days === null ? "Not enough data" : days(d.days) }] };
        },
      },
    });
  }, [points]);

  return (
    <div className={`mt-6 text-ink-3 ${CHART_TOOLTIP_CLASSES}`}>
      <Chart definition={definition} height={360} initialWidth={1000} ariaLabel="Age of Money by month" />
    </div>
  );
}
