import { useMemo, useState } from "react";
import { Check, Search, Wallet } from "lucide-react";
import { Amount, useMoney } from "@/components/budget/demo-mode";
import { cn } from "@/lib/utils";
import { useMediaQuery } from "@/hooks/use-media-query";

export type CoverSource = { id: string | null; name: string; group: string; available: number };

/**
 * Popover body: pick where to take money from to cover an overspent category.
 * `id: null` is Ready to Assign.
 */
export function CoverOverspending({
  categoryName,
  shortfall,
  sources,
  onCover,
}: {
  categoryName: string;
  shortfall: number;
  sources: CoverSource[];
  onCover: (source: CoverSource, amount: number) => void;
}) {
  const money = useMoney();
  const [query, setQuery] = useState("");
  const touch = useMediaQuery("(pointer: coarse)");
  const q = query.trim().toLowerCase();
  const rta = sources.find((s) => s.id === null);
  const showRta = rta && (!q || "ready to assign".includes(q));

  const groups = useMemo(() => {
    const out: Array<{ name: string; items: CoverSource[] }> = [];
    for (const s of sources) {
      if (s.id === null) continue;
      if (q && !s.name.toLowerCase().includes(q) && !s.group.toLowerCase().includes(q)) continue;
      const last = out.at(-1);
      if (last && last.name === s.group) last.items.push(s);
      else out.push({ name: s.group, items: [s] });
    }
    return out;
  }, [sources, q]);

  const empty = !showRta && groups.length === 0;

  return (
    // Fits the space Radix measured beside the trigger; the source list scrolls inside it.
    <div className="flex max-h-[var(--radix-popover-content-available-height,32rem)] w-[20rem] max-w-[calc(100vw-1rem)] flex-col">
      <div className="shrink-0 px-4 pb-3 pt-4">
        <div className="text-[12px] font-medium text-ink-3">Cover {categoryName}</div>
        <Amount cents={shortfall} className="figure-lg mt-1 block tabular-nums" />
      </div>

      <div className="shrink-0 px-3 pb-2">
        <label className="flex items-center gap-2 rounded-lg bg-surface-2 px-2.5 py-2 ring-1 ring-line transition-shadow focus-within:ring-brand">
          <Search className="size-4 shrink-0 text-ink-3" />
          <input
            // On touch, focusing would open the keyboard over the list.
            autoFocus={!touch}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Take money from…"
            className="w-full bg-transparent text-[14px] outline-none placeholder:text-ink-3"
          />
        </label>
      </div>

      <div className="min-h-0 max-h-[20rem] flex-1 overflow-y-auto overscroll-contain border-t border-line px-1.5 pb-1.5 pt-1">
        {showRta && rta && (
          <SourceRow
            source={rta}
            shortfall={shortfall}
            onCover={onCover}
            icon={<Wallet className="size-4" />}
            className="mb-1"
          />
        )}
        {groups.map((g) => (
          <div key={g.name}>
            <div className="px-2.5 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-3">{g.name}</div>
            {g.items.map((s) => (
              <SourceRow key={s.id} source={s} shortfall={shortfall} onCover={onCover} />
            ))}
          </div>
        ))}
        {empty && <div className="px-4 py-8 text-center text-[13px] text-ink-3">Nothing with money available.</div>}
      </div>
    </div>
  );
}

function SourceRow({
  source,
  shortfall,
  onCover,
  icon,
  className,
}: {
  source: CoverSource;
  shortfall: number;
  onCover: (source: CoverSource, amount: number) => void;
  icon?: React.ReactNode;
  className?: string;
}) {
  const money = useMoney();
  const take = Math.min(shortfall, source.available);
  const full = take === shortfall;
  return (
    <button
      onClick={() => onCover(source, take)}
      title={full ? `Cover all ${money(shortfall)}` : `Take ${money(take)} (partial)`}
      className={cn(
        "group flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left transition-colors hover:bg-surface-3 focus-visible:bg-surface-3 focus-visible:outline-none",
        className,
      )}
    >
      {icon && <span className="text-brand">{icon}</span>}
      <span className="min-w-0 flex-1 truncate text-[14px] font-medium">{source.name}</span>
      <span className={cn("text-[13px] tabular-nums", full ? "font-semibold text-ink" : "text-ink-3")}>
        {money(source.available)}
      </span>
      <span className="flex w-5 justify-end">
        {full ? (
          <Check className="size-4 text-brand" strokeWidth={2.5} />
        ) : (
          <span className="size-1.5 rounded-full bg-ink-3/40" title="Partial" />
        )}
      </span>
    </button>
  );
}
