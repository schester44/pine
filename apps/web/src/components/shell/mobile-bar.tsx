import { useLocation } from "@tanstack/react-router";
import { Dialog as SheetPrimitive } from "radix-ui";
import { Menu } from "lucide-react";
import { useEffect, useState } from "react";
import { AppRail } from "./app-rail";
import { PineMark } from "./pine-mark";

/** Below `md` the rail is hidden; this top bar opens it as a left drawer. */
export function MobileBar({
  budgetId,
  fallbackBudgetId,
  budgetName,
}: {
  budgetId?: string;
  fallbackBudgetId?: string;
  budgetName?: string;
}) {
  const [open, setOpen] = useState(false);
  const pathname = useLocation({ select: (l) => l.pathname });
  // Close after navigating from the drawer.
  useEffect(() => setOpen(false), [pathname]);

  return (
    <SheetPrimitive.Root open={open} onOpenChange={setOpen}>
      <header className="z-30 flex h-14 shrink-0 items-center gap-2 border-b border-line bg-page/95 px-2 backdrop-blur md:hidden">
        <SheetPrimitive.Trigger
          aria-label="Open menu"
          className="flex size-10 items-center justify-center rounded-full text-ink-2 transition-colors hover:bg-surface-3 hover:text-ink"
        >
          <Menu className="size-5" />
        </SheetPrimitive.Trigger>
        <PineMark className="size-7 shrink-0" />
        <span className="min-w-0 truncate text-[15px] font-bold">{budgetName ?? "Pine"}</span>
      </header>
      <SheetPrimitive.Portal>
        <SheetPrimitive.Overlay className="fixed inset-0 z-50 bg-black/50 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 md:hidden" />
        <SheetPrimitive.Content
          aria-describedby={undefined}
          className="fixed inset-y-0 left-0 z-50 w-[85vw] max-w-[300px] shadow-pop data-[state=closed]:animate-out data-[state=closed]:slide-out-to-left data-[state=closed]:duration-200 data-[state=open]:animate-in data-[state=open]:slide-in-from-left data-[state=open]:duration-300 md:hidden"
        >
          <SheetPrimitive.Title className="sr-only">Navigation</SheetPrimitive.Title>
          <AppRail budgetId={budgetId} fallbackBudgetId={fallbackBudgetId} drawer />
        </SheetPrimitive.Content>
      </SheetPrimitive.Portal>
    </SheetPrimitive.Root>
  );
}
