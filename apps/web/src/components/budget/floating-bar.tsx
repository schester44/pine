import { cn } from "@/lib/utils";

/**
 * High-contrast bar that floats over the bottom of its (relative) container.
 * Used for bulk actions in the register and the ⌘F category search on the Plan page.
 */
export function FloatingBar({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-4 z-30 flex justify-center px-3 sm:bottom-6 sm:px-6">
      <div
        className={cn(
          "pointer-events-auto flex h-12 max-w-full items-center gap-1 overflow-x-auto rounded-2xl bg-ink px-2 text-[14px] text-surface shadow-[0_16px_40px_-12px_rgba(0,0,0,0.45)] animate-in fade-in slide-in-from-bottom-2",
          className,
        )}
      >
        {children}
      </div>
    </div>
  );
}

/** Button style for items inside a FloatingBar. */
export const floatingBtn =
  "flex h-9 shrink-0 items-center gap-1.5 rounded-xl px-3 font-semibold text-surface/90 transition-colors hover:bg-surface/15 hover:text-surface data-[state=open]:bg-surface/15";

export function FloatingDivider() {
  return <span className="mx-1 h-5 w-px shrink-0 bg-surface/25" />;
}
