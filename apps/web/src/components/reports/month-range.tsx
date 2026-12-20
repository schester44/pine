import { useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { addMonths, monthRange } from "@pine/budget";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { monthLabel } from "@/lib/money";
import { cn } from "@/lib/utils";

const short = (m: string) => {
  const [mon, yr] = monthLabel(m).split(" ");
  return `${mon!.slice(0, 3)} ${yr}`;
};

/**
 * Month range picker: arrows shift the range by its length, the popover has presets and a
 * from/to month picker. `min`/`max` bound the months that have data.
 */
export function MonthRange({
  from,
  to,
  min,
  max,
  onChange,
}: {
  from: string;
  to: string;
  min: string;
  max: string;
  onChange: (from: string, to: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const len = monthRange(from, to).length;
  const year = max.slice(0, 4);
  const presets: Array<[string, string, string]> = [
    ["This Month", max, max],
    ["Latest 3 Months", addMonths(max, -2), max],
    ["This Year", `${year}-01`, max],
    ["Last Year", `${Number(year) - 1}-01`, `${Number(year) - 1}-12`],
    ["Latest 12 Months", addMonths(max, -11), max],
    ["All Dates", min, max],
  ];
  const clamp = (m: string) => (m < min ? min : m > max ? max : m);
  const set = (f: string, t: string) => onChange(clamp(f), clamp(t));
  const months = monthRange(min, max).reverse();

  return (
    <div className="flex items-center rounded-full bg-surface shadow-card">
      <button
        aria-label="Earlier"
        disabled={from <= min}
        onClick={() => set(addMonths(from, -len), addMonths(from, -1))}
        className="px-3 py-2 text-ink-2 hover:text-ink disabled:text-ink-3/40"
      >
        <ChevronLeft className="size-4" />
      </button>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button className="flex items-center gap-2 border-x border-line px-3 py-2 text-[14px] font-semibold text-ink-2 hover:bg-surface-2 hover:text-ink">
            <CalendarDays className="size-4" />
            {from === to ? short(from) : `${short(from)} – ${short(to)}`}
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[360px] p-3">
          <div className="grid grid-cols-2 gap-1.5">
            {presets.map(([label, f, t]) => (
              <button
                key={label}
                onClick={() => {
                  set(f, t);
                  setOpen(false);
                }}
                className={cn(
                  "rounded-lg px-2.5 py-1.5 text-left text-[13px] font-medium hover:bg-surface-2",
                  clamp(f) === from && clamp(t) === to && "bg-brand-soft text-brand-soft-ink",
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="mt-3 grid grid-cols-2 gap-3 border-t border-line pt-3 text-[12px] font-semibold text-ink-3">
            <label className="space-y-1">
              From
              <select
                value={from}
                onChange={(e) => set(e.target.value, e.target.value > to ? e.target.value : to)}
                className="block w-full rounded-lg border border-line bg-surface px-2 py-1.5 text-[14px] font-medium text-ink"
              >
                {months.map((m) => (
                  <option key={m} value={m}>
                    {short(m)}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              To
              <select
                value={to}
                onChange={(e) => set(e.target.value < from ? e.target.value : from, e.target.value)}
                className="block w-full rounded-lg border border-line bg-surface px-2 py-1.5 text-[14px] font-medium text-ink"
              >
                {months.map((m) => (
                  <option key={m} value={m}>
                    {short(m)}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </PopoverContent>
      </Popover>
      <button
        aria-label="Later"
        disabled={to >= max}
        onClick={() => set(addMonths(to, 1), addMonths(to, len))}
        className="px-3 py-2 text-ink-2 hover:text-ink disabled:text-ink-3/40"
      >
        <ChevronRight className="size-4" />
      </button>
    </div>
  );
}
