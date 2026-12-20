// Shared pieces for the Investments page, the Overview and an account's Holdings tab: the value
// chart, the holdings table and the activity list. Data comes from entities/budget/investments.ts.
import { Fragment, useId, useMemo, useState } from "react";
import { areaY, defineChart, dot, lineY } from "@tanstack/charts";
import { crosshair } from "@tanstack/charts/crosshair";
import { decorative } from "@tanstack/charts/mark/decorative";
import { Chart } from "@tanstack/charts/react";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import { scalePoint } from "@tanstack/charts/scales/point";
import { tooltip } from "@tanstack/charts/tooltip";
import { ArrowDown, ArrowDownRight, ArrowUp, ArrowUpDown, ArrowUpRight, ChevronRight } from "lucide-react";
import type { CombinedHolding, Holding, HoldingActivity } from "@pine/budget";
import { CHART_TOOLTIP_CLASSES, compact } from "@/components/reports/shared";
import { MoneyChart, useMoney } from "@/components/budget/demo-mode";
import { money as rawMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

const dayLabel = (d: string, withYear = false) =>
  new Date(`${d}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", ...(withYear ? { year: "numeric" } : {}) });

export const shares = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 4 });
export const pct = (n: number) => `${n >= 0 ? "+" : "−"}${Math.abs(n).toFixed(2)}%`;

/** Green up / red down amount, optional percent of `base`. */
export function Gain({ value, base, className }: { value: number; base?: number | null; className?: string }) {
  const money = useMoney();
  const up = value >= 0;
  return (
    <span className={cn("tabular-nums", up ? "text-brand-strong" : "text-neg", className)}>
      {up ? "+" : "−"}
      {money(Math.abs(value))}
      {base ? <span className="ml-1 opacity-80">({pct((value / base) * 100)})</span> : null}
    </span>
  );
}

// ─── Chart ──────────────────────────────────────────────────────────────────

export const RANGES = { "1m": 30, "3m": 91, ytd: -1, "1y": 365, all: Infinity } as const;
export type Range = keyof typeof RANGES;
const RANGE_LABELS: Record<Range, string> = { "1m": "1M", "3m": "3M", ytd: "YTD", "1y": "1Y", all: "All" };

export function sliceRange<T extends { date: string }>(points: T[], range: Range): T[] {
  if (points.length === 0) return points;
  const last = points.at(-1)!.date;
  const days = RANGES[range];
  const from =
    days === -1
      ? `${last.slice(0, 4)}-01-01`
      : days === Infinity
        ? ""
        : new Date(Date.parse(`${last}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
  return points.filter((p) => p.date >= from);
}

export function RangePicker({ value, onChange }: { value: Range; onChange: (r: Range) => void }) {
  return (
    <div className="flex rounded-full bg-surface-2 p-1">
      {(Object.keys(RANGES) as Range[]).map((r) => (
        <button
          key={r}
          onClick={() => onChange(r)}
          className={cn(
            "rounded-full px-3 py-1 text-[13px] font-medium text-ink-2 transition-colors",
            r === value ? "bg-surface text-ink shadow-card" : "hover:text-ink",
          )}
        >
          {RANGE_LABELS[r]}
        </button>
      ))}
    </div>
  );
}

/** Value over time, one point per day. Needs at least two days to draw. */
/**
 * Daily value line. `variant="gradient"` draws it like the Overview Spending card: always green,
 * a fill that fades downward, a line that brightens to the right and a dot on the latest value.
 */
export function ValueChart({
  points,
  height = 260,
  variant = "plain",
}: {
  points: Array<{ date: string; value: number }>;
  height?: number;
  variant?: "plain" | "gradient";
}) {
  // SVG ids can't contain the colons React puts in useId values.
  const gid = `value-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const definition = useMemo(() => {
    const values = points.map((p) => p.value / 100);
    const lo = Math.min(...values);
    const hi = Math.max(...values);
    const pad = Math.max((hi - lo) * 0.15, hi * 0.005, 1);
    const every = Math.max(1, Math.ceil(points.length / 8));
    const labeled = new Set(points.filter((_, i) => (points.length - 1 - i) % every === 0).map((p) => p.date));
    const data = points.map((p) => ({ date: p.date, value: p.value / 100 }));
    const up = (points.at(-1)?.value ?? 0) >= (points[0]?.value ?? 0);
    const stroke = up ? "var(--accent-strong)" : "var(--neg)";
    if (variant === "gradient") {
      const green = "var(--accent)";
      // An SVG gradient needs a nonzero bounding box; keep a solid stroke for flat series.
      const flat = values.every((v) => v === values[0]);
      return defineChart({
        theme: { grid: "var(--line)" },
        gradients: [
          {
            id: `${gid}-fill`,
            x1: 0, x2: 0, y1: 0, y2: 1,
            stops: [
              { offset: 0, color: green, opacity: 0.21 },
              { offset: 0.55, color: green, opacity: 0.045 },
              { offset: 1, color: green, opacity: 0 },
            ],
          },
          {
            id: `${gid}-line`,
            x1: 0, x2: 1, y1: 0, y2: 0,
            stops: [{ offset: 0, color: green, opacity: 0.78 }, { offset: 1, color: green }],
          },
        ],
        marks: [
          crosshair({ x: true, y: false }),
          decorative(areaY(data, { x: "date", y: "value", y1: lo - pad, fill: `url(#${gid}-fill)`, fillOpacity: 1 })),
          lineY(data, { id: "value", x: "date", y: "value", stroke: flat ? green : `url(#${gid}-line)`, strokeWidth: 2.25 }),
          decorative(dot(data.slice(-1), { x: "date", y: "value", r: 3.5, fill: "var(--surface)", stroke: green, strokeWidth: 1.5 })),
        ],
        scales: {
          x: { scale: () => scalePoint<string>().padding(0.02), axis: { ticks: { format: (d: string) => (labeled.has(d) ? dayLabel(d) : "") } } },
          y: {
            scale: scaleLinear().domain([lo - pad, hi + pad]),
            grid: true,
            axis: { ticks: { count: 4, format: (v: number) => compact(v * 100) } },
          },
        },
        focus: "nearest-x",
        maxFocusDistance: Number.POSITIVE_INFINITY,
        focusRing: false,
        tooltip: {
          use: tooltip,
          content: (pts) => {
            const d = (pts.find((x) => x.markId === "value") ?? pts[0])?.datum as { date: string; value: number } | undefined;
            if (!d) return { rows: [] };
            return { title: dayLabel(d.date, true), rows: [{ label: "Value", value: rawMoney(Math.round(d.value * 100)), color: green }] };
          },
        },
      });
    }
    return defineChart({
      marks: [
        crosshair({ x: true, y: false }),
        areaY(data, { x: "date", y: "value", y1: lo - pad, fill: up ? "var(--accent)" : "var(--neg)", fillOpacity: 0.12 }),
        lineY(data, { id: "value", x: "date", y: "value", stroke, strokeWidth: 2 }),
      ],
      scales: {
        x: { scale: () => scalePoint<string>().padding(0.02), axis: { ticks: { format: (d: string) => (labeled.has(d) ? dayLabel(d) : "") } } },
        y: {
          scale: scaleLinear().domain([lo - pad, hi + pad]),
          grid: true,
          axis: { ticks: { count: 4, format: (v: number) => compact(v * 100) } },
        },
      },
      focus: "nearest-x",
      maxFocusDistance: Number.POSITIVE_INFINITY,
      tooltip: {
        use: tooltip,
        content: (pts) => {
          const d = (pts.find((x) => x.markId === "value") ?? pts[0])?.datum as { date: string; value: number } | undefined;
          if (!d) return { rows: [] };
          return { title: dayLabel(d.date, true), rows: [{ label: "Value", value: rawMoney(Math.round(d.value * 100)) }] };
        },
      },
    });
  }, [points, variant, gid]);

  if (points.length < 2) {
    return (
      <div className="flex items-center justify-center rounded-xl border border-dashed border-line text-center text-[13px] text-ink-3" style={{ height }}>
        The chart fills in as bank sync saves snapshots (every 6 hours).
        <br />
        History starts {points[0] ? dayLabel(points[0].date, true) : "with the first sync"}.
      </div>
    );
  }
  return (
    <MoneyChart>
      <div className={`text-ink-3 ${CHART_TOOLTIP_CLASSES}`}>
        <Chart definition={definition} height={height} initialWidth={900} ariaLabel="Value over time" />
      </div>
    </MoneyChart>
  );
}

// ─── Holdings table ─────────────────────────────────────────────────────────

type Row = Holding & { accounts?: CombinedHolding["accounts"] };

type SortKey = "symbol" | "shares" | "price" | "value" | "share" | "avgCost" | "gain";
const gainOf = (h: Row) => (h.cost !== null && !h.cash ? h.value - h.cost : null);
const SORTS: Record<SortKey, (h: Row) => number | string | null> = {
  symbol: (h) => h.symbol,
  shares: (h) => h.shares,
  price: (h) => (h.shares && !h.cash ? h.value / h.shares : null),
  value: (h) => h.value,
  share: (h) => h.value,
  avgCost: (h) => (h.cost !== null && h.shares && !h.cash ? h.cost / h.shares : null),
  gain: gainOf,
};

/**
 * Positions sorted by value. With `accountNames`, rows holding a ticker in more than one account
 * expand to show each account's part.
 */
export function HoldingsTable({ holdings, total, accountNames }: { holdings: Row[]; total: number; accountNames?: Map<string, string> }) {
  const money = useMoney();
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (s: string) => setOpen((o) => (o.has(s) ? new Set([...o].filter((x) => x !== s)) : new Set([...o, s])));
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "value", desc: true });
  const sorted = useMemo(() => {
    const val = SORTS[sort.key];
    return [...holdings].sort((a, b) => {
      // Uninvested cash (SPAXX and other money market funds) always goes last.
      if (a.cash !== b.cash) return a.cash ? 1 : -1;
      const x = val(a);
      const y = val(b);
      // Missing values (no cost, cash price) always sort last.
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
      const c = typeof x === "string" ? x.localeCompare(y as string) : (x as number) - (y as number);
      return sort.desc ? -c : c;
    });
  }, [holdings, sort]);
  const header = (key: SortKey, label: string, className?: string) => {
    const active = sort.key === key;
    return (
      <th className={cn("whitespace-nowrap px-3 py-2.5 text-right", className)} aria-sort={active ? (sort.desc ? "descending" : "ascending") : "none"}>
        <button
          onClick={() => setSort(active ? { key, desc: !sort.desc } : { key, desc: key !== "symbol" })}
          className={cn(
            "inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-[0.06em] transition-colors hover:text-ink",
            active ? "text-ink" : "text-ink-3",
          )}
        >
          {label}
          {active ? (
            sort.desc ? <ArrowDown className="size-3" /> : <ArrowUp className="size-3" />
          ) : (
            <ArrowUpDown className="size-3 opacity-40" />
          )}
        </button>
      </th>
    );
  };
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[860px] text-[13px]">
        <thead className="border-b border-line">
          <tr>
            {header("symbol", "Holding", "pl-5 text-left")}
            {header("shares", "Shares")}
            {header("price", "Price")}
            {header("value", "Value")}
            {header("share", "% of total")}
            {header("avgCost", "Avg cost")}
            {header("gain", "Gain", "pr-5")}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {sorted.map((h) => {
            const multi = !!accountNames && (h.accounts?.length ?? 0) > 1;
            const isOpen = open.has(h.symbol);
            const price = h.shares ? h.value / h.shares : null;
            const gain = h.cost !== null && !h.cash ? h.value - h.cost : null;
            return (
              <Fragment key={h.symbol}>
                <tr className={cn("hover:bg-surface-2", multi && "cursor-pointer")} onClick={multi ? () => toggle(h.symbol) : undefined}>
                  <td className="py-2.5 pl-5 pr-3">
                    <div className="flex items-center gap-2.5">
                      <span
                        className={cn(
                          "inline-flex h-6 min-w-12 items-center justify-center rounded-md px-1.5 font-mono text-[11px] font-bold",
                          h.cash ? "bg-surface-3 text-ink-2" : "bg-brand-soft text-brand-soft-ink",
                        )}
                      >
                        {h.symbol.length > 6 ? h.symbol.slice(0, 6) : h.symbol}
                      </span>
                      <div className="min-w-0">
                        <div className="max-w-[300px] truncate font-medium">{h.cash ? "Cash · " : ""}{h.name}</div>
                        {accountNames && h.accounts && (
                          <div className="flex items-center gap-1 text-[11px] text-ink-3">
                            {multi && <ChevronRight className={cn("size-3 transition-transform", isOpen && "rotate-90")} />}
                            {h.accounts.length === 1 ? accountNames.get(h.accounts[0]!.accountId) : `${h.accounts.length} accounts`}
                          </div>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="px-3 text-right tabular-nums">{shares(h.shares)}</td>
                  <td className="px-3 text-right tabular-nums">{price !== null && !h.cash ? money(Math.round(price)) : "—"}</td>
                  <td className="px-3 text-right font-semibold tabular-nums">{money(h.value)}</td>
                  <td className="px-3 text-right tabular-nums text-ink-2">
                    <div className="flex items-center justify-end gap-2">
                      <span className="h-1.5 w-12 overflow-hidden rounded-full bg-surface-3">
                        <span className="block h-full rounded-full bg-brand" style={{ width: `${total ? Math.min(100, (h.value / total) * 100) : 0}%` }} />
                      </span>
                      {total ? ((h.value / total) * 100).toFixed(1) : "0.0"}%
                    </div>
                  </td>
                  <td className="px-3 text-right tabular-nums text-ink-2">
                    {h.cost !== null && h.shares && !h.cash ? money(Math.round(h.cost / h.shares)) : "—"}
                  </td>
                  <td className="py-2.5 pl-3 pr-5 text-right">{gain !== null ? <Gain value={gain} base={h.cost} /> : <span className="text-ink-3">—</span>}</td>
                </tr>
                {multi &&
                  isOpen &&
                  h.accounts!.map((a) => (
                    <tr key={a.accountId} className="bg-surface-2/60 text-[12px] text-ink-2">
                      <td className="py-1.5 pl-[86px] pr-3">{accountNames!.get(a.accountId)}</td>
                      <td className="px-3 text-right tabular-nums">{shares(a.shares)}</td>
                      <td />
                      <td className="px-3 text-right tabular-nums">{money(a.value)}</td>
                      <td colSpan={3} />
                    </tr>
                  ))}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ─── Activity ───────────────────────────────────────────────────────────────

/** Buys and sells inferred from snapshots, newest first. */
export function ActivityList({ items, accountNames, limit = 30 }: { items: HoldingActivity[]; accountNames?: Map<string, string>; limit?: number }) {
  const money = useMoney();
  const [all, setAll] = useState(false);
  if (items.length === 0) {
    return (
      <p className="px-5 py-6 text-[13px] text-ink-3">
        No changes yet. Buys and sells show up here once two syncs see different share counts.
      </p>
    );
  }
  const shown = all ? items : items.slice(0, limit);
  let lastDate = "";
  return (
    <div>
      <ul>
        {shown.map((e, i) => {
          const header = e.date !== lastDate;
          lastDate = e.date;
          const buy = e.kind === "BUY";
          const verb = buy ? (e.opened ? "Bought (new)" : "Bought") : e.closed ? "Sold all" : "Sold";
          return (
            <li key={i}>
              {header && <div className="bg-surface-2 px-5 py-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-3">{dayLabel(e.date, true)}</div>}
              <div className="flex items-center gap-3 px-5 py-2 text-[13px]">
                <span className={cn("flex size-6 items-center justify-center rounded-full", buy ? "bg-brand-soft text-brand-soft-ink" : "bg-neg-soft text-neg-soft-ink")}>
                  {buy ? <ArrowDownRight className="size-3.5" /> : <ArrowUpRight className="size-3.5" />}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate">
                    <span className="font-medium">{verb}</span> {shares(e.shares)} <span className="font-mono font-semibold">{e.symbol}</span>
                  </div>
                  <div className="truncate text-[11px] text-ink-3">
                    {e.name}
                    {accountNames && ` · ${accountNames.get(e.accountId) ?? ""}`}
                  </div>
                </div>
                <span className="tabular-nums text-ink-2">≈ {money(e.value)}</span>
              </div>
            </li>
          );
        })}
      </ul>
      {items.length > limit && (
        <button onClick={() => setAll(!all)} className="w-full border-t border-line px-5 py-2.5 text-[13px] font-medium text-ink-2 hover:text-ink">
          {all ? "Show less" : `Show all ${items.length}`}
        </button>
      )}
    </div>
  );
}
