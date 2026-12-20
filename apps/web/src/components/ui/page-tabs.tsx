import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Page-level tab row (Reports, Developers, an account's Holdings/Transactions): pills that wrap
 * instead of scrolling. The active pill is a white surface with a border.
 */
export function PageTabs({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <nav aria-label={label} className={cn("flex flex-wrap gap-1", className)}>
      {children}
    </nav>
  );
}

export const pageTabClass =
  "whitespace-nowrap rounded-full border border-transparent px-3 py-1.5 text-[13px] font-semibold text-ink-2 transition-colors hover:bg-surface-3 hover:text-ink focus-visible:outline-2 focus-visible:outline-brand";
export const pageTabActiveClass = "border-line! bg-surface! text-ink!";

/** Button variant for tabs held in state or search params instead of routes. */
export function PageTabButton({ active, className, ...props }: React.ComponentProps<"button"> & { active: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      className={cn(pageTabClass, active && pageTabActiveClass, className)}
      {...props}
    />
  );
}
