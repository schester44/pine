import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { monthLabel } from "@/lib/money";
import { useMoney } from "@/components/budget/demo-mode";
import { cn } from "@/lib/utils";

/** Report filters are remembered per report and budget in this browser, like YNAB. */
export function useSavedFilters<T extends object>(key: string) {
  const [saved, setSaved] = useState<Partial<T>>({});
  useEffect(() => {
    try {
      setSaved(JSON.parse(localStorage.getItem(key) ?? "{}"));
    } catch {
      setSaved({});
    }
  }, [key]);
  const update = (patch: Partial<T>) =>
    setSaved((s) => {
      const next = { ...s, ...patch };
      localStorage.setItem(key, JSON.stringify(next));
      return next;
    });
  return [saved, update] as const;
}

/** Signed amount with an arrow, and the percentage of `base`. `good` decides the color. */
export function Change({
  value,
  base,
  sign,
  good = value >= 0,
  neutral,
}: {
  value: number;
  base: number;
  sign?: boolean;
  good?: boolean;
  neutral?: boolean;
}) {
  const money = useMoney();
  const pct = base !== 0 ? (value / Math.abs(base)) * 100 : null;
  const up = value >= 0;
  const amount = `${up ? "+" : "−"}${money(Math.abs(value))}`;
  const pctText = pct === null ? null : `${Math.abs(pct) >= 1000 ? Math.round(Math.abs(pct)).toLocaleString() : Math.abs(pct).toFixed(1)}%`;
  return (
    <span className="inline-flex items-center gap-1.5 tabular-nums">
      {sign && <span className="text-ink">{amount}</span>}
      <span className={cn("inline-flex items-center gap-1", neutral ? "text-ink-2" : good ? "text-brand-strong" : "text-neg")}>
        {up ? <ArrowUp className="size-4" /> : <ArrowDown className="size-4" />}
        {!sign && amount}
        {pctText && <span>{sign ? pctText : `(${pctText})`}</span>}
      </span>
    </span>
  );
}

export const shortMonth = (m: string) => {
  const [mon, yr] = monthLabel(m).split(" ");
  return `${mon!.slice(0, 3)} ’${yr!.slice(2)}`;
};

const percent = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1 });
export const formatRate = (rate: number | null) => (rate === null ? "—" : percent.format(rate));

/** Axis label: $1.2K, $3.5M, −$200K. */
export function compact(cents: number) {
  const d = cents / 100;
  const a = Math.abs(d);
  const s = a >= 1e6 ? `${+(a / 1e6).toFixed(2)}M` : a >= 1e3 ? `${+(a / 1e3).toFixed(1)}K` : `${Math.round(a)}`;
  return `${d < 0 ? "−" : ""}$${s}`;
}

/**
 * Classes for a TanStack Charts container: the dark hover box (same in light and dark mode, with a
 * hairline border so it stands out on a dark page) and its row layout.
 */
export const CHART_TOOLTIP_CLASSES =
  "[--ts-chart-tooltip-background:#101413] [--ts-chart-tooltip-color:#f4f4f4] [--ts-chart-tooltip-border:1px_solid_rgb(255_255_255/0.12)] [--ts-chart-tooltip-border-radius:10px] [--ts-chart-tooltip-shadow:0_12px_32px_-8px_rgb(0_0_0/0.5)]";
