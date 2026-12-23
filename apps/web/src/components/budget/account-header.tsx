import { CircleAlert, CircleHelp, Pencil } from "lucide-react";
import { Amount, MoneyText, useMoney } from "@/components/budget/demo-mode";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export type HeaderPill = {
  label: string;
  value: number;
  tone?: "warn" | "neg" | "pos" | "neutral";
  alert?: boolean;
  help?: string;
};

/**
 * Account header: title and meta on top, then the balance equation
 * (cleared + uncleared = working) with optional pills on the right (card payment details).
 */
export function AccountHeader({
  title,
  meta,
  stats,
  pills,
  primary,
  actions,
}: {
  title: string;
  meta?: Array<{ icon?: React.ReactNode; label: React.ReactNode; title?: string }>;
  stats: Array<{ label: string; value: number; icon?: React.ReactNode }>;
  pills?: HeaderPill[];
  /** Text action grouped with the edit menu (e.g. Reconcile). */
  primary?: { label: string; onClick: () => void };
  actions?: Array<{ label: string; onSelect: () => void; destructive?: boolean }>;
}) {
  const money = useMoney();
  return (
    <header>
      <div className="flex items-start gap-3 px-1 pb-4 pt-1 sm:gap-4 sm:px-2 sm:pb-5 sm:pt-3">
        <div className="min-w-0 flex-1">
          <h1 className="page-title truncate max-sm:text-[1.5rem]">{title}</h1>
          {meta && meta.length > 0 && (
            <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-ink-3">
              {meta.map((m, i) => (
                <span key={i} title={m.title} className="flex items-center gap-1.5">
                  {m.icon}
                  {m.label}
                </span>
              ))}
            </div>
          )}
        </div>
        {((actions && actions.length > 0) || primary) && (
          <div className="flex h-10 shrink-0 items-center rounded-full bg-surface p-1 shadow-card">
            {actions && actions.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger
                  className="flex size-8 items-center justify-center rounded-full text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink"
                  aria-label="Edit account"
                >
                  <Pencil className="size-4" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-44 rounded-xl p-1">
                  {actions.map((a) => (
                    <DropdownMenuItem key={a.label} onClick={a.onSelect} className={cn("rounded-lg text-[13px]", a.destructive && "text-neg")}>
                      {a.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {actions && actions.length > 0 && primary && <span className="mx-1 h-5 w-px bg-line" aria-hidden />}
            {primary && (
              <button
                onClick={primary.onClick}
                className="flex h-8 items-center rounded-full px-3.5 text-[14px] font-medium text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink"
              >
                {primary.label}
              </button>
            )}
          </div>
        )}
      </div>

      {(stats.length > 0 || (pills && pills.length > 0)) && (
      <div className="card mb-3 flex flex-wrap items-center gap-x-10 gap-y-3 px-4 py-4 sm:mb-4 sm:px-6 sm:py-5">
        <div className="flex min-w-0 items-center gap-2.5 sm:gap-5">
          {stats.map((s, i) => (
            <div key={s.label} className="flex min-w-0 items-center gap-2.5 sm:gap-5">
              {i > 0 && (
                <span className="text-[18px] font-light text-ink-3/70">{i === stats.length - 1 && stats.length > 2 ? "=" : "+"}</span>
              )}
              <div>
                <Amount cents={s.value} className={cn("figure-md block tabular-nums max-sm:text-[1rem]", s.value < 0 && "text-neg")} />
                <div className="flex items-center gap-1 text-[12px] font-medium leading-tight text-ink-3">
                  {s.icon}
                  {s.label}
                </div>
              </div>
            </div>
          ))}
        </div>
        {pills && pills.length > 0 && (
          <div className="flex items-center gap-8 sm:ml-auto">
            {pills.map((p) => (
              <div key={p.label} className="flex flex-col items-start gap-1">
                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[14px] font-bold tabular-nums",
                    p.tone === "warn" && "bg-warn text-warn-ink",
                    p.tone === "neg" && "bg-neg text-neg-ink",
                    p.tone === "pos" && "bg-pos text-pos-ink",
                    (!p.tone || p.tone === "neutral") && "bg-surface-3 text-ink-2",
                  )}
                >
                  {p.alert && <CircleAlert className="size-3.5" strokeWidth={2.75} />}
                  {money(p.value)}
                </span>
                <span className="flex items-center gap-1 text-[12px] font-medium text-ink-3">
                  {p.help && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <CircleHelp className="size-3.5 cursor-help" aria-label={`About ${p.label}`} />
                      </TooltipTrigger>
                      <TooltipContent className="max-w-64"><MoneyText>{p.help}</MoneyText></TooltipContent>
                    </Tooltip>
                  )}
                  {p.label}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
      )}
    </header>
  );
}
