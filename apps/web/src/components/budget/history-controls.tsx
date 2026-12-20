import { useRouter } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { History, Redo2, Undo2 } from "lucide-react";
import { getHistoryAction, redoAction, undoAction } from "@/entities/budget/actions";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { MoneyText } from "./demo-mode";

type HistoryState = Awaited<ReturnType<typeof getHistoryAction>>;

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const mod = isMac ? "⌘" : "Ctrl+";

/** Fires after any budget mutation so the controls can refresh their labels. */
export const HISTORY_EVENT = "pine:history-changed";
export const notifyHistoryChanged = () => window.dispatchEvent(new Event(HISTORY_EVENT));

/**
 * Undo / redo for the whole budget, backed by the server change log.
 * Keyboard: ⌘Z / Ctrl+Z to undo, ⇧⌘Z / Ctrl+Y to redo (ignored while typing in a field).
 */
export function HistoryControls({ budgetId, canEdit }: { budgetId: string; canEdit: boolean }) {
  const router = useRouter();
  const [state, setState] = useState<HistoryState | null>(null);
  const busy = useRef(false);

  const load = useCallback(async () => {
    if (!canEdit) return;
    setState(await getHistoryAction({ data: { budgetId } }));
  }, [budgetId, canEdit]);

  // Refresh on mount, after every router reload (all mutations invalidate), and on demand.
  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);
  useEffect(() => {
    const onChange = () => load();
    window.addEventListener(HISTORY_EVENT, onChange);
    return () => window.removeEventListener(HISTORY_EVENT, onChange);
  }, [load]);
  useEffect(() => router.subscribe("onResolved", () => load()), [router, load]);

  const runRef = useRef<(d: "undo" | "redo") => void>(() => {});
  const run = useCallback(
    async (direction: "undo" | "redo") => {
      if (busy.current) return;
      busy.current = true;
      try {
        const res = direction === "undo" ? await undoAction({ data: { budgetId } }) : await redoAction({ data: { budgetId } });
        if (!res) {
          toast(direction === "undo" ? "Nothing to undo" : "Nothing to redo");
          return;
        }
        await router.invalidate();
        toast(<MoneyText>{`${direction === "undo" ? "Undid" : "Redid"}: ${res.label}`}</MoneyText>, {
          action: {
            label: direction === "undo" ? "Redo" : "Undo",
            onClick: () => runRef.current(direction === "undo" ? "redo" : "undo"),
          },
        });
      } catch (err) {
        toast.error(<MoneyText>{err instanceof Error ? err.message : `Couldn't ${direction}`}</MoneyText>);
      } finally {
        busy.current = false;
        load();
      }
    },
    [budgetId, router, load],
  );
  useEffect(() => {
    runRef.current = run;
  }, [run]);

  useEffect(() => {
    if (!canEdit) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const t = e.target as HTMLElement | null;
      // Let fields keep their own text undo.
      if (t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))) return;
      const k = e.key.toLowerCase();
      if (k === "z" && !e.shiftKey) {
        e.preventDefault();
        run("undo");
      } else if ((k === "z" && e.shiftKey) || (k === "y" && !isMac)) {
        e.preventDefault();
        run("redo");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canEdit, run]);

  if (!canEdit) return null;

  const btn = cn(
    "flex size-8 items-center justify-center rounded-full text-ink-3 transition-colors hover:bg-surface-3 hover:text-ink disabled:pointer-events-none disabled:opacity-35",
  );

  return (
    <div className="flex items-center gap-0.5">
      <Tooltip>
        <TooltipTrigger asChild>
          <button className={btn} disabled={!state?.undoLabel} onClick={() => run("undo")} aria-label="Undo">
            <Undo2 className="size-4" />
          </button>
        </TooltipTrigger>
        <TooltipContent>
          {state?.undoLabel ? <MoneyText>{`Undo ${state.undoLabel}`}</MoneyText> : "Nothing to undo"} <span className="opacity-60">· {mod}Z</span>
        </TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <button className={btn} disabled={!state?.redoLabel} onClick={() => run("redo")} aria-label="Redo">
            <Redo2 className="size-4" />
          </button>
        </TooltipTrigger>
        <TooltipContent>
          {state?.redoLabel ? <MoneyText>{`Redo ${state.redoLabel}`}</MoneyText> : "Nothing to redo"}{" "}
          <span className="opacity-60">· {isMac ? "⇧⌘Z" : "Ctrl+Y"}</span>
        </TooltipContent>
      </Tooltip>
      <RecentChanges state={state} />
    </div>
  );
}

function RecentChanges({ state }: { state: HistoryState | null }) {
  const items = state?.recent ?? [];
  return (
    <Popover>
      <PopoverTrigger
        className="flex size-8 items-center justify-center rounded-full text-ink-3 transition-colors hover:bg-surface-3 hover:text-ink data-[state=open]:bg-surface-3"
        aria-label="Recent changes"
      >
        <History className="size-4" />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="border-b border-line px-4 py-3">
          <div className="text-[14px] font-bold">Recent changes</div>
          <div className="text-[12px] text-ink-3">
            Undo goes back through these in order. Faded ones were undone and can be redone.
          </div>
        </div>
        <div className="max-h-80 overflow-y-auto py-1">
          {items.length === 0 && <div className="px-4 py-6 text-center text-[13px] text-ink-3">No changes yet.</div>}
          {items.map((c) => (
            <div key={c.id} className={cn("flex items-baseline gap-3 px-4 py-1.5", c.undone && "opacity-45")}>
              <span className={cn("min-w-0 flex-1 truncate text-[13px]", c.undone && "line-through decoration-ink-3/60")}><MoneyText>{c.label}</MoneyText></span>
              <span className="shrink-0 text-[11px] tabular-nums text-ink-3">{timeAgo(new Date(c.createdAt))}</span>
            </div>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function timeAgo(d: Date) {
  const s = Math.round((Date.now() - d.getTime()) / 1000);
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
