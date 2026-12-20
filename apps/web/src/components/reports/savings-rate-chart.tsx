import { useMemo } from "react";
import { defineChart, lineY } from "@tanstack/charts";
import { crosshair } from "@tanstack/charts/crosshair";
import { Chart } from "@tanstack/charts/react";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import { scalePoint } from "@tanstack/charts/scales/point";
import { tooltip } from "@tanstack/charts/tooltip";
import { CHART_TOOLTIP_CLASSES, formatRate, shortMonth } from "@/components/reports/shared";
import { monthLabel } from "@/lib/money";

type Point = { month: string; rate: number | null; rollingRate: number | null };

export function SavingsRateChart({ points }: { points: Point[] }) {
  const hasRolling = points.some((p) => p.rollingRate !== null);
  const definition = useMemo(() => {
    // A single bad month (e.g. -536%) would flatten everything else, so cap the axis at ±100%
    // (always keeping the trailing line in view). Points beyond it are clipped; the tooltip
    // still shows the real value.
    const rates = points.map((p) => p.rate ?? 0);
    const rolling = points.map((p) => p.rollingRate ?? 0);
    const lo = Math.min(0, Math.max(-1, Math.min(...rates)), ...rolling);
    const hi = Math.max(0.1, Math.min(1, Math.max(...rates)), ...rolling);
    return defineChart({
      clip: true,
      marks: [
        crosshair({ x: true, y: false }),
        lineY(points, {
          x: "month", y: "rate", stroke: "var(--ink-3)", strokeWidth: 2, strokeDasharray: "4 3", points: true,
        }),
        lineY(points, {
          x: "month", y: "rollingRate", stroke: "var(--accent-strong)", strokeWidth: 2.5, points: true,
        }),
      ],
      scales: {
        x: {
          scale: () => scalePoint<string>().padding(0.4),
          axis: { ticks: { format: (m: string) => points.length <= 6 || (points.length - 1 - points.findIndex((p) => p.month === m)) % 2 === 0 ? shortMonth(m) : "" } },
        },
        y: {
          scale: scaleLinear().domain([lo, hi]),
          nice: true,
          grid: true,
          axis: { ticks: { count: 5, format: formatRate } },
        },
      },
      focus: "nearest-x",
      tooltip: {
        use: tooltip,
        content: (pts) => {
          const p = pts[0]?.datum as Point | undefined;
          if (!p) return { rows: [] };
          return {
            title: monthLabel(p.month),
            rows: [
              { label: "Monthly rate", value: formatRate(p.rate) },
              ...(hasRolling ? [{ label: "Trailing 12 months", value: formatRate(p.rollingRate) }] : []),
            ],
          };
        },
      },
    });
  }, [points, hasRolling]);

  if (!points.some((p) => p.rate !== null || p.rollingRate !== null)) {
    return <p className="text-sm text-ink-3">Savings rates appear once a completed month has positive recorded income.</p>;
  }

  return (
    <div className={`text-ink-3 ${CHART_TOOLTIP_CLASSES}`}>
      <div className="mb-2 flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-ink-2">
        <span className="inline-flex items-center gap-2"><span className="w-5 border-t-2 border-dashed border-ink-3" /> Monthly rate</span>
        {hasRolling && <span className="inline-flex items-center gap-2"><span className="w-5 border-t-2 border-brand-strong" /> Trailing 12 months</span>}
      </div>
      <Chart definition={definition} height={240} initialWidth={900} ariaLabel="Monthly and trailing 12-month take-home savings rate" />
    </div>
  );
}
