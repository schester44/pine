import { Fragment, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronDown } from "lucide-react";
import { Popover as PopoverPrimitive } from "radix-ui";
import { Popover, PopoverContent } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export type RegisterOption = { value: string; label: string; group?: string; keywords?: string };

/** Keep focus in the cell while browsing options so Tab still follows the register columns. */
export function RegisterCombobox({
  field,
  label,
  value,
  options,
  onCommit,
  onType,
  disabled,
  className,
}: {
  field: "account" | "payee" | "category";
  label: string;
  value: string;
  options: RegisterOption[];
  onCommit: (value: string, row: HTMLElement | null) => void;
  /** Payees also accept a name that isn't in the list. */
  onType?: (value: string) => void;
  disabled?: boolean;
  className: string;
}) {
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<number>();
  const selectedLabel = options.find((o) => o.value === value)?.label;
  const expanded = open && !disabled;
  const words = (query ?? "").trim().toLowerCase().split(/\s+/);
  const matches = expanded
    ? options.filter((o) => {
        const text = `${o.label} ${o.group ?? ""} ${o.keywords ?? ""}`.toLowerCase();
        return words.every((word) => text.includes(word));
      }).slice(0, onType ? 50 : undefined)
    : [];
  const selectedIndex = matches.findIndex((o) => o.value === value);
  const active = highlight ?? (onType ? selectedIndex : query ? 0 : Math.max(selectedIndex, 0));
  const activeId = matches[active] ? `${listId}-${active}` : undefined;

  useEffect(() => {
    if (activeId) list.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  const close = () => {
    setOpen(false);
    setQuery(null);
    setHighlight(undefined);
  };
  const commit = (next: string) => {
    close();
    onCommit(next, input.current?.closest<HTMLElement>("[data-draft-row]") ?? null);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.defaultPrevented || e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!expanded) return setOpen(true);
      if (matches.length) {
        const next = active < 0 ? (e.key === "ArrowDown" ? 0 : matches.length - 1) : active + (e.key === "ArrowDown" ? 1 : -1);
        setHighlight(Math.min(matches.length - 1, Math.max(0, next)));
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (!expanded) return setOpen(true);
      if (matches[active]) commit(matches[active].value);
      else if (onType) commit(value);
    }
  };

  return (
    <Popover open={expanded} onOpenChange={(next) => (next ? setOpen(true) : close())}>
      <PopoverPrimitive.Anchor className="relative">
        <input
          ref={input}
          data-field={field}
          role="combobox"
          aria-label={label}
          aria-autocomplete="list"
          aria-expanded={expanded}
          aria-controls={expanded ? listId : undefined}
          aria-activedescendant={activeId}
          autoComplete="off"
          disabled={disabled}
          className={cn(className, !onType && "pr-6 disabled:opacity-50")}
          placeholder={disabled ? "No category needed" : selectedLabel ?? label}
          value={onType ? value : expanded ? query ?? "" : disabled ? "" : selectedLabel ?? ""}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onBlur={close}
          onChange={(e) => {
            setOpen(true);
            setQuery(e.target.value);
            setHighlight(undefined);
            onType?.(e.target.value);
          }}
          onKeyDown={onKeyDown}
        />
        {!onType && <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-2 top-1/2 size-3.5 -translate-y-1/2 text-ink-3" />}
      </PopoverPrimitive.Anchor>
      <PopoverContent
        align="start"
        role="presentation"
        className="w-[min(max(12rem,var(--radix-popover-trigger-width)),var(--radix-popover-content-available-width))]"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        onInteractOutside={(e) => { if (e.target === input.current) e.preventDefault(); }}
        onEscapeKeyDown={(e) => {
          // Dismiss the list without also cancelling the transaction edit.
          e.preventDefault();
          close();
        }}
      >
        <div ref={list} id={listId} role="listbox" aria-label={label} className="max-h-[min(22rem,var(--radix-popover-content-available-height))] overflow-y-auto overscroll-contain p-1">
          {matches.length === 0 && <div className="px-2 py-2 text-[13px] text-ink-3">No matches</div>}
          {matches.map((option, i) => (
            <Fragment key={option.value}>
              {option.group && option.group !== matches[i - 1]?.group && (
                <div role="presentation" className="px-2 pb-1 pt-2 text-xs font-semibold text-ink-3">{option.group}</div>
              )}
              <div
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                data-active={i === active}
                className={cn("flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-[13px]", i === active && "bg-brand-soft text-brand-soft-ink")}
                onMouseMove={() => setHighlight(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => commit(option.value)}
              >
                <Check aria-hidden="true" className={cn("size-3.5 shrink-0", value !== option.value && "invisible")} />
                {option.label}
              </div>
            </Fragment>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
