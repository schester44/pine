import { useMemo, useState } from "react";
import { ChevronDown, Search } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export type FilterItem = { id: string; name: string; group: string; closed?: boolean; hint?: string };
export type FilterAccount = { id: string; name: string; closed: boolean; group: "cash" | "credit" | "loans" | "tracking" };

const ACCOUNT_GROUPS = [
  { key: "cash", label: "Cash Accounts" },
  { key: "credit", label: "Credit Accounts" },
  { key: "loans", label: "Loans" },
  { key: "tracking", label: "Tracking Accounts" },
];

export function AccountFilter(props: { accounts: FilterAccount[]; excluded: string[]; onChange: (excluded: string[]) => void }) {
  return <GroupedFilter noun="Accounts" groups={ACCOUNT_GROUPS} items={props.accounts} excluded={props.excluded} onChange={props.onChange} />;
}

/**
 * YNAB-style picker (accounts, categories): groups with select-all checkboxes, search,
 * Select All / None, Cancel / Done. Works on the excluded ids, so new items start included.
 */
export function GroupedFilter({
  noun,
  groups: groupDefs,
  items: accounts,
  excluded,
  onChange,
}: {
  noun: string;
  groups: Array<{ key: string; label: string }>;
  items: FilterItem[];
  excluded: string[];
  onChange: (excluded: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Set<string>>(new Set(excluded));
  const [q, setQ] = useState("");

  const groups = useMemo(
    () =>
      groupDefs.map((g) => ({
        ...g,
        accounts: accounts
          .filter((a) => a.group === g.key)
          // Open accounts first, closed ones after.
          .sort((a, b) => Number(!!a.closed) - Number(!!b.closed)),
      })).filter((g) => g.accounts.length > 0),
    [accounts, groupDefs],
  );

  const included = accounts.length - excluded.filter((id) => accounts.some((a) => a.id === id)).length;
  const label =
    included === accounts.length ? `All ${noun}` : included === 0 ? `No ${noun}` : `${included} of ${accounts.length} ${noun}`;

  const toggle = (ids: string[], on: boolean) =>
    setDraft((d) => {
      const n = new Set(d);
      for (const id of ids) on ? n.delete(id) : n.add(id);
      return n;
    });

  const match = (a: FilterItem) => !q || a.name.toLowerCase().includes(q.toLowerCase());

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setDraft(new Set(excluded)), setQ("");
      }}
    >
      <PopoverTrigger asChild>
        <button className="flex items-center gap-2 rounded-full bg-surface px-4 py-2 shadow-card text-[14px] font-semibold text-ink-2 hover:bg-surface-2 hover:text-ink">
          {label} <ChevronDown className="size-4" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="flex max-h-[min(560px,80vh)] w-[380px] flex-col">
        <div className="p-3">
          <div className="flex items-center gap-2 rounded-lg border border-line px-2.5 focus-within:border-brand">
            <Search className="size-4 text-ink-3" />
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={`Search ${noun.toLowerCase()}`}
              className="h-9 flex-1 bg-transparent text-[14px] outline-none"
            />
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-2">
          {groups.map((g) => {
            const shown = g.accounts.filter(match);
            if (shown.length === 0) return null;
            const ids = g.accounts.map((a) => a.id);
            const on = ids.filter((id) => !draft.has(id)).length;
            return (
              <div key={g.key} className="mb-1">
                <Check
                  label={g.label}
                  bold
                  checked={on === ids.length}
                  indeterminate={on > 0 && on < ids.length}
                  onChange={(v) => toggle(ids, v)}
                />
                {shown.map((a) => (
                  <Check
                    key={a.id}
                    className="pl-7"
                    label={a.name}
                    muted={a.closed}
                    hint={a.hint ?? (a.closed ? "closed" : undefined)}
                    checked={!draft.has(a.id)}
                    onChange={(v) => toggle([a.id], v)}
                  />
                ))}
              </div>
            );
          })}
        </div>
        <div className="flex items-center gap-1 border-t border-line p-3">
          <button className="rounded-lg px-2 py-1.5 text-[13px] font-semibold text-brand-strong hover:bg-surface-2" onClick={() => setDraft(new Set())}>
            Select All
          </button>
          <button
            className="rounded-lg px-2 py-1.5 text-[13px] font-semibold text-brand-strong hover:bg-surface-2"
            onClick={() => setDraft(new Set(accounts.map((a) => a.id)))}
          >
            Select None
          </button>
          <button className="ml-auto rounded-lg px-3 py-1.5 text-[13px] font-semibold hover:bg-surface-2" onClick={() => setOpen(false)}>
            Cancel
          </button>
          <button
            className="rounded-lg bg-brand px-3.5 py-1.5 text-[13px] font-semibold text-brand-ink hover:bg-brand-strong"
            onClick={() => {
              onChange([...draft]);
              setOpen(false);
            }}
          >
            Done
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function Check({
  label,
  checked,
  indeterminate,
  onChange,
  bold,
  muted,
  hint,
  className,
}: {
  label: string;
  checked: boolean;
  indeterminate?: boolean;
  onChange: (v: boolean) => void;
  bold?: boolean;
  muted?: boolean;
  hint?: string;
  className?: string;
}) {
  return (
    <label className={cn("flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-[14px] hover:bg-surface-2", className)}>
      <input
        type="checkbox"
        className="size-4 accent-[var(--accent)]"
        checked={checked}
        ref={(el) => {
          if (el) el.indeterminate = !!indeterminate;
        }}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className={cn("min-w-0 flex-1 truncate", bold && "font-semibold", muted && "text-ink-3")}>{label}</span>
      {hint && <span className="text-[11px] uppercase tracking-wide text-ink-3">{hint}</span>}
    </label>
  );
}
