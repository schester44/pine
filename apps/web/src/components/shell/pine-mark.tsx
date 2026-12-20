import { cn } from "@/lib/utils";

/** Green tile with a tiered pine tree. */
export function PineMark({ className }: { className?: string }) {
  return (
    <span
      className={cn("inline-flex items-center justify-center rounded-xl bg-rta text-rta-ink", className)}
      aria-hidden
    >
      <svg viewBox="0 0 24 24" className="size-[62%]" fill="currentColor">
        <path d="M12 2 6.5 9h3L5 15h4.5L5.5 20H11v2h2v-2h5.5l-4-5H19l-4.5-6h3z" />
      </svg>
    </span>
  );
}
