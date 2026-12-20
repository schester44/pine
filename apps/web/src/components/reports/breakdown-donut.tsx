// Spending Breakdown donut on TanStack Charts: one arc per slice, two-line labels outside the
// big slices. The center shows the total, or the hovered slice (name, amount, share) while the
// other slices and labels dim, like YNAB. Clicking a slice calls onSelect with its key (the page
// opens that slice's transactions).
import { useMemo, useState } from "react";
import { defineChart } from "@tanstack/charts";
import { pie, polar, radialArc, radialText } from "@tanstack/charts/polar";
import { Chart } from "@tanstack/charts/react";
import { decorative } from "@tanstack/charts/mark/decorative";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import { money } from "@/lib/money";

export type DonutSlice = {
  key: string;
  name: string;
  spent: number;
  share: number;
  color: string;
};

const pct = (share: number) => `${Math.round(share * 100)}%`;
const pctFine = (share: number) => `${(share * 100).toFixed(share < 0.1 ? 1 : 0)}%`;

// While a slice is hovered, labels of the other slices fade with them.
const dimOthers = {
  when: (c: { datum: { key: string }; focus?: { primary?: { datum: unknown } } }) => {
    const focused = (c.focus?.primary?.datum as { key?: string } | undefined)?.key;
    return focused !== undefined && focused !== c.datum.key;
  },
  style: { opacity: 0.35 },
};

export function BreakdownDonut({
  slices,
  total,
  onSelect,
}: {
  slices: DonutSlice[];
  total: number;
  onSelect: (key: string) => void;
}) {
  const [hovered, setHovered] = useState<DonutSlice | null>(null);
  const definition = useMemo(() => {
    const arcs = pie(slices, { value: "spent", gapAngle: 0.012 });
    // Labels only where a slice is big enough to point at (YNAB labels the top few).
    const labeled = arcs.filter((a) => a.share >= 0.08);
    const outerLabel = (offset: number) => ({
      angle: "angle" as const,
      radius: 1,
      radiusOffset: offset,
      anchor: "outside" as const,
      key: "key" as const,
    });
    return defineChart({
      marks: [
        polar({
          id: "donut",
          radiusRatio: 0.72,
          scales: { angle: null, radius: null },
          marks: [
            radialArc(arcs, {
              id: "slices",
              innerRadius: ({ radius }) => radius * 0.67,
              cornerRadius: 3,
              key: "key",
              fill: (d) => d.color,
              states: [{ when: { focus: "unmatched" }, style: { opacity: 0.3 } }],
            }),
          ],
        }),
        // Labels and the center total are decoration: no hover targets or focus rings.
        decorative(
          polar({
            id: "labels",
            radiusRatio: 0.72,
            scales: { angle: { scale: scaleLinear().domain([0, 2 * Math.PI]) }, radius: { scale: scaleLinear().domain([0, 1]) } },
            marks: [
              radialText(labeled, {
                ...outerLabel(26),
                text: "name",
                fill: "currentColor",
                fontSize: 14,
                fontWeight: 600,
                dy: -9,
                states: [dimOthers],
              }),
              radialText(labeled, {
                ...outerLabel(26),
                text: (d) => `${money(d.spent)} (${pct(d.share)})`,
                fill: "var(--ink-3)",
                fontSize: 13,
                dy: 9,
                states: [dimOthers],
              }),
            ],
          }),
        ),
      ],
      focusRing: false,
      scales: { x: null, y: null },
    });
  }, [slices]);

  return (
    <div className="relative text-ink [&_path]:cursor-pointer">
      <Chart
        definition={definition}
        height={410}
        initialWidth={760}
        ariaLabel="Spending breakdown"
        onSelect={(point) => {
          const d = point?.datum as { key?: string } | undefined;
          if (d?.key) onSelect(d.key);
        }}
        onFocusChange={(point) => {
          const key = (point?.datum as { key?: string } | undefined)?.key;
          setHovered(slices.find((s) => s.key === key) ?? null);
        }}
      />
      {/* Center of the donut (the polar container is centered in the chart). */}
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
        {hovered ? (
          <>
            <div className="max-w-[220px] truncate text-[14px] text-ink-2">{hovered.name}</div>
            <div className="figure-lg tabular-nums">{money(hovered.spent)}</div>
            <div className="text-[14px] font-medium tabular-nums">{pctFine(hovered.share)}</div>
          </>
        ) : (
          <>
            <div className="text-[14px] text-ink-3">Total spending</div>
            <div className="figure-lg tabular-nums">{money(total)}</div>
          </>
        )}
      </div>
    </div>
  );
}
