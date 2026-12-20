// Spending Trends chart on TanStack Charts: stacked bars per month, total line, average rule.
import { useMemo } from "react";
import { barY, defineChart, lineY, ruleY, stack } from "@tanstack/charts";
import { crosshair } from "@tanstack/charts/crosshair";
import { Chart } from "@tanstack/charts/react/tooltip";
import { scaleBand } from "@tanstack/charts/scales/band";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import { scaleOrdinal } from "@tanstack/charts/scales/ordinal";
import { tooltip } from "@tanstack/charts/tooltip";
import type { SpendingMonth } from "@pine/budget";
import { CHART_TOOLTIP_CLASSES, compact, shortMonth } from "@/components/reports/shared";
import { money, monthLabel } from "@/lib/money";

type Series = { key: string; name: string; color: string };

export function SpendingTrendsChart({
  months,
  series,
  fold,
  average,
}: {
  months: SpendingMonth[];
  series: Series[];
  fold: (k: string) => string;
  average: number;
}) {
  const definition = useMemo(() => {
    // One row per month × series (cents → dollars). Net refunds in a series draw nothing.
    const segments = months.flatMap((m) => {
      const by = new Map<string, number>();
      for (const [k, v] of Object.entries(m.byKey)) by.set(fold(k), (by.get(fold(k)) ?? 0) + v);
      return series
        .filter((s) => (by.get(s.key) ?? 0) > 0)
        .map((s) => ({ month: m.month, series: s.key, amount: by.get(s.key)! / 100 }));
    });
    const totals = months.map((m) => ({ month: m.month, total: m.total / 100 }));
    const names = new Map(series.map((s) => [s.key, s.name]));

    return defineChart({
      marks: [
        crosshair({ x: { band: { fillOpacity: 0.06 } }, y: false }),
        barY(segments, {
          id: "spending",
          x: "month",
          y: "amount",
          color: "series",
          // First series on top of the stack, like YNAB.
          layout: stack({ order: series.map((s) => s.key), reverse: true }),
          maxThickness: 120,
        }),
        ruleY([average / 100], { stroke: "currentColor", strokeOpacity: 0.5, strokeDasharray: "6 5" }),
        lineY(totals, { id: "total", x: "month", y: "total", stroke: "currentColor", strokeOpacity: 0.55, strokeWidth: 1.5, points: true }),
      ],
      scales: {
        x: {
          scale: () => scaleBand<string>().padding(0.45),
          axis: { ticks: { format: (m: string) => shortMonth(m) } },
        },
        y: {
          scale: scaleLinear,
          nice: true,
          grid: true,
          axis: { ticks: { format: (v: number) => compact(v * 100) } },
        },
      },
      color: {
        scale: scaleOrdinal<string, string>()
          .domain(series.map((s) => s.key))
          .range(series.map((s) => s.color)),
      },
      focus: "group-x",
      maxFocusDistance: Number.POSITIVE_INFINITY,
      tooltip: {
        use: tooltip,
        anchor: "group-center",
        placement: ["right", "left", "top"],
        // Heading = month and its total; then one row per series, largest first.
        // Heading = month and its total; one row per series, largest first, with its share of the
        // month. The React body below lays these out as aligned columns.
        content: (points) => {
          const month = String(points[0]?.xValue ?? "");
          const total = totals.find((t) => t.month === month)?.total ?? 0;
          const rows = points
            .filter((p) => p.markId === "spending")
            .map((p) => ({ datum: p.datum as (typeof segments)[number], color: p.color }))
            .sort((a, b) => b.datum.amount - a.datum.amount)
            .map(({ datum, color }) => ({
              label: names.get(datum.series) ?? datum.series,
              value: `${share(datum.amount, total)}\t${money(Math.round(datum.amount * 100))}`,
              color,
            }));
          return { title: `${monthLabel(month)}\t${money(Math.round(total * 100))}`, rows };
        },
      },
    });
  }, [months, series, fold, average]);

  return (
    <div className={`mt-6 text-ink-3 ${CHART_TOOLTIP_CLASSES}`}>
      <Chart
        definition={definition}
        height={380}
        initialWidth={1000}
        ariaLabel="Monthly spending by category"
        renderTooltipBody={({ content }) => (typeof content === "string" ? content : <TooltipTable content={content} />)}
      />
    </div>
  );
}

const share = (part: number, total: number) => (total > 0 ? `${((part / total) * 100).toFixed(part / total < 0.1 ? 1 : 0)}%` : "");

/**
 * Month heading with its total, then name / % of month / amount columns. A React body replaces the
 * built-in surface (transparent, unstyled), so the box is styled here.
 */
function TooltipTable({ content }: { content: { title?: string; rows: readonly { label: string; value: string; color?: string }[] } }) {
  const [month, total] = (content.title ?? "").split("\t");
  return (
    <div className="min-w-[280px] rounded-[10px] border border-white/12 bg-[#101413] px-3 py-2.5 text-[12px] text-[#f4f4f4] shadow-[0_12px_32px_-8px_rgb(0_0_0/0.5)]">
      <div className="mb-1.5 flex justify-between gap-6 font-semibold">
        <span>{month}</span>
        <span className="tabular-nums">{total}</span>
      </div>
      <table className="w-full">
        <tbody>
          {content.rows.map((r) => {
            const [pct, amount] = r.value.split("\t");
            return (
              <tr key={r.label}>
                <td className="py-px pr-1.5">
                  <span className="block size-2 rounded-sm" style={{ background: r.color }} />
                </td>
                <td className="max-w-[220px] truncate py-px pr-4 opacity-85">{r.label}</td>
                <td className="py-px pr-3 text-right tabular-nums opacity-60">{pct}</td>
                <td className="py-px text-right tabular-nums">{amount}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
