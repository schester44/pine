import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { createContext, use, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  ChartBarDecreasing,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Clock,
  Plus,
  PlusCircle,
  Search,
  Skull,
  SlidersHorizontal,
  X,
} from "lucide-react";
import z from "zod";
import { addMonths, currentMonth, evaluateTarget, type TargetSpec } from "@pine/budget";
import {
  createCategoryAction,
  createCategoryGroupAction,
  renameCategoryAction,
  reorderCategoriesAction,
} from "@/entities/budget-categories/actions";
import {
  getBudgetMonthAction,
  getMonthSpendingAction,
  moveMoneyAction,
  setAssignedAction,
  assignFromReadyAction,
  listCategoryActivityAction,
} from "@/entities/budget/actions";
import { SpendingVsLastMonth } from "@/components/budget/month-spending-chart";
import { centsToInput, money as formatMoney, monthLabel, parseMoney } from "@/lib/money";
import { Amount, MoneyInput, MoneyText, useDemoMode, useMoney } from "@/components/budget/demo-mode";
import { cn } from "@/lib/utils";
import { keepValueOnOperator } from "@/lib/money-input";
import { DataPanel, DataPanelBody, DataPanelHeader } from "@/components/ui/card";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { CoverOverspending, type CoverSource } from "@/components/budget/cover-overspending";
import { TargetEditor } from "@/components/budget/target-editor";
import { HistoryControls } from "@/components/budget/history-controls";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { useMediaQuery } from "@/hooks/use-media-query";
import { FloatingBar } from "@/components/budget/floating-bar";
import { AssignMenu, type AssignTarget } from "@/components/budget/assign-menu";
import {
  CategoryList,
  SortableLedger,
  useActiveDrag,
  useLiveLayout,
  useSortableCategory,
  useSortableGroup,
  type Layout,
} from "@/components/budget/sortable-ledger";

export const Route = createFileRoute("/_authed/b/$budgetId/")({
  validateSearch: z.object({ month: z.string().regex(/^\d{4}-\d{2}$/).optional() }),
  loaderDeps: ({ search }) => ({ month: search.month }),
  loader: async ({ params, deps }) => {
    const month = deps.month ?? currentMonth();
    const [budget, spending] = await Promise.all([
      getBudgetMonthAction({ data: { budgetId: params.budgetId, month } }),
      getMonthSpendingAction({ data: { budgetId: params.budgetId, month } }),
    ]);
    return { ...budget, spending };
  },
  component: PlanPage,
});

type Data = Awaited<ReturnType<typeof getBudgetMonthAction>> & { spending: Record<string, number> };
type Group = Data["groups"][number];
type Category = Group["categories"][number];
type Filter = "all" | "overspent" | "available" | "empty";

const FILTERS: Array<{ key: Filter; label: string; test: (c: Category) => boolean }> = [
  { key: "all", label: "All", test: () => true },
  { key: "overspent", label: "Overspent", test: (c) => c.available < 0 },
  { key: "available", label: "Money Available", test: (c) => c.available > 0 },
  { key: "empty", label: "Unfunded", test: (c) => c.available === 0 && c.assigned === 0 },
];

/**
 * Apply pending assignment edits to server data. Within the edited month, changing a category's
 * assigned amount by Δ changes its available by Δ and Ready to Assign by −Δ, so this is exact.
 * (Later months are recomputed by the server on the next load.)
 */
function applyPending(data: Data, pending: Map<string, number>): Data {
  if (pending.size === 0) return data;
  let rtaDelta = 0;
  const groups = data.groups.map((g) => {
    let changed = false;
    const categories = g.categories.map((c) => {
      const next = pending.get(c.id);
      if (next === undefined || next === c.assigned) return c;
      changed = true;
      const delta = next - c.assigned;
      rtaDelta -= delta;
      const available = c.available + delta;
      // Re-split overspending: cash portion first (matches the engine).
      const over = Math.max(0, -available);
      const cashOverspent = Math.min(c.cashOverspent, over);
      return { ...c, assigned: next, available, cashOverspent, creditOverspent: over - cashOverspent };
    });
    if (!changed) return g;
    return {
      ...g,
      categories,
      assigned: categories.reduce((x, c) => x + c.assigned, 0),
      available: categories.reduce((x, c) => x + c.available, 0),
    };
  });
  return {
    ...data,
    groups,
    summary: {
      ...data.summary,
      assigned: data.summary.assigned - rtaDelta,
      readyToAssign: data.summary.readyToAssign + rtaDelta,
    },
  };
}

function PlanPage() {
  const serverData = Route.useLoaderData();
  const { budgetId } = Route.useParams();
  const router = useRouter();
  const canEdit = serverData.budget.canEdit;
  const [filter, setFilter] = useState<Filter>("all");
  const progressBarsKey = `pine:plan:${budgetId}:progress-bars`;
  const [showProgressBars, setShowProgressBars] = useState(true);
  useEffect(() => {
    let show = true;
    try {
      show = localStorage.getItem(progressBarsKey) !== "off";
    } catch {
      // Keep the default when browser storage is blocked.
    }
    // oxlint-disable-next-line react/set-state-in-effect -- Read the browser-only preference after hydration.
    setShowProgressBars(show);
  }, [progressBarsKey]);

  function toggleProgressBars(show: boolean) {
    setShowProgressBars(show);
    try {
      localStorage.setItem(progressBarsKey, show ? "on" : "off");
    } catch {
      // The setting still works for this visit if browser storage is blocked.
    }
  }

  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const query = search.trim().toLowerCase();

  // ⌘F / Ctrl+F focuses the category search instead of the browser's find.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setSearchOpen(true);
        // The input mounts on open; focus it on the next frame.
        requestAnimationFrame(() => {
          searchRef.current?.focus();
          searchRef.current?.select();
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  // categoryId -> assigned amount not yet confirmed by a server reload.
  const [pending, setPending] = useState<Map<string, number>>(new Map());

  // Drop overrides the server has caught up with (or that belong to another month).
  const [seenData, setSeenData] = useState(serverData);
  if (seenData !== serverData) {
    setSeenData(serverData);
    if (pending.size > 0) {
      const server = new Map(serverData.groups.flatMap((g) => g.categories.map((c) => [c.id, c.assigned])));
      const next = new Map([...pending].filter(([id, v]) => seenData.month === serverData.month && server.get(id) !== v));
      if (next.size !== pending.size) setPending(next);
    }
  }

  const withPending = useMemo(() => applyPending(serverData, pending), [serverData, pending]);

  // Optimistic category order: held until the server's order matches it.
  const [pendingLayout, setPendingLayout] = useState<Layout | null>(null);
  const serverLayout = useMemo<Layout>(
    () => serverData.groups.filter((g) => !g.isSystem).map((g) => ({ id: g.id, categoryIds: g.categories.map((c) => c.id) })),
    [serverData],
  );
  if (pendingLayout && JSON.stringify(pendingLayout) === JSON.stringify(serverLayout)) setPendingLayout(null);
  const data = useMemo(() => applyLayout(withPending, pendingLayout), [withPending, pendingLayout]);
  const refresh = () => router.invalidate();
  const allCategories = useMemo(() => data.groups.flatMap((g) => g.categories), [data.groups]);
  const selected = allCategories.find((c) => c.id === selectedId) ?? null;
  const filterTest = FILTERS.find((f) => f.key === filter)!.test;
  const groupNameOf = useMemo(
    () => new Map(data.groups.flatMap((g) => g.categories.map((c) => [c.id, g.name.toLowerCase()] as const))),
    [data.groups],
  );
  const matchesSearch = (c: Category) =>
    !query || c.name.toLowerCase().includes(query) || !!groupNameOf.get(c.id)?.includes(query);
  const test = (c: Category) => filterTest(c) && matchesSearch(c);
  const narrowed = filter !== "all" || !!query;


  const assignedOf = (id: string) => allCategories.find((c) => c.id === id)?.assigned ?? 0;

  /** Optimistically set several categories' assigned amounts, then persist with `persist`. */
  const commitChanges = async (changes: Array<{ categoryId: string; amount: number }>, persist: () => Promise<unknown>) => {
    const previous = changes.map((c) => ({ categoryId: c.categoryId, amount: assignedOf(c.categoryId) }));
    setPending((p) => {
      const next = new Map(p);
      for (const c of changes) next.set(c.categoryId, c.amount);
      return next;
    });
    try {
      await persist();
      await refresh();
    } catch (err) {
      setPending((p) => {
        const next = new Map(p);
        for (const c of previous) next.set(c.categoryId, c.amount);
        return next;
      });
      toast.error(err instanceof Error ? err.message : "Failed to save");
    }
  };

  const assign = (c: Category, amount: number) => {
    if (amount === c.assigned) return;
    return commitChanges([{ categoryId: c.id, amount }], () =>
      setAssignedAction({ data: { categoryId: c.id, month: data.month, amount } }),
    );
  };

  const cover = (target: Category, source: CoverSource, amount: number) => {
    if (amount <= 0) return;
    const changes = [{ categoryId: target.id, amount: target.assigned + amount }];
    if (source.id) changes.push({ categoryId: source.id, amount: assignedOf(source.id) - amount });
    const fromName = source.id ? source.name : "Ready to Assign";
    return commitChanges(changes, async () => {
      await moveMoneyAction({
        data: { budgetId, month: data.month, fromCategoryId: source.id, toCategoryId: target.id, amount },
      });
      toast.success(<MoneyText>{`Moved ${formatMoney(amount)} from ${fromName} to ${target.name}`}</MoneyText>);
    });
  };

  // Assign menu: every visible normal category, with what its target still needs.
  const assignTargets = useMemo<AssignTarget[]>(
    () =>
      data.groups
        .filter((g) => !g.isSystem)
        .flatMap((g) =>
          g.categories
            .filter((c) => !c.hidden && c.kind === "NORMAL")
            .map((c) => ({
              id: c.id,
              name: c.name,
              group: g.name,
              needed: c.target ? evaluateTarget(c.target as TargetSpec, data.month, c, formatMoney).remaining : 0,
            })),
        ),
    [data],
  );

  const assignManually = (categoryId: string, amount: number) => {
    const c = categoryById.get(categoryId);
    if (!c) return;
    return commitChanges([{ categoryId, amount: c.assigned + amount }], async () => {
      await moveMoneyAction({ data: { budgetId, month: data.month, fromCategoryId: null, toCategoryId: categoryId, amount } });
      toast.success(<MoneyText>{`Assigned ${formatMoney(amount)} to ${c.name}`}</MoneyText>);
    });
  };

  const autoAssign = (items: Array<{ categoryId: string; amount: number }>) => {
    const total = items.reduce((s, i) => s + i.amount, 0);
    return commitChanges(
      items.map((i) => ({ categoryId: i.categoryId, amount: assignedOf(i.categoryId) + i.amount })),
      async () => {
        await assignFromReadyAction({ data: { budgetId, month: data.month, label: "Auto-assign underfunded", items } });
        toast.success(<MoneyText>{`Assigned ${formatMoney(total)} to ${items.length} ${items.length === 1 ? "category" : "categories"}`}</MoneyText>);
      },
    );
  };

  // Sources for covering: Ready to Assign, then every category with money left.
  const coverSources = useMemo<CoverSource[]>(() => {
    const out: CoverSource[] = [];
    if (data.summary.readyToAssign > 0) {
      out.push({ id: null, name: "Ready to Assign", group: "Ready to Assign", available: data.summary.readyToAssign });
    }
    for (const g of data.groups) {
      if (g.isSystem) continue;
      for (const c of g.categories) {
        if (c.available > 0 && c.kind === "NORMAL") out.push({ id: c.id, name: c.name, group: g.name, available: c.available });
      }
    }
    return out;
  }, [data]);

  const coverCtx: CoverCtx = canEdit ? { sources: coverSources, cover } : null;

  const reorder = async (next: Layout) => {
    setPendingLayout(next);
    try {
      await reorderCategoriesAction({ data: { budgetId, groups: next } });
      await refresh();
    } catch (err) {
      setPendingLayout(null);
      toast.error(err instanceof Error ? err.message : "Failed to reorder");
    }
  };
  // Dragging only makes sense on the full, uncollapsed list.
  const sortable = canEdit && !narrowed;
  const categoryById = new Map(allCategories.map((c) => [c.id, c]));
  const groupById = new Map(data.groups.map((g) => [g.id, g]));

  const addGroup = async () => {
    const name = prompt("New category group");
    if (!name) return;
    await createCategoryGroupAction({ data: { budgetId, name } });
    refresh();
  };

  return (
    <CoverContext value={coverCtx}>
    <CategoryLookupCtx value={categoryById}>
    <FundContext value={canEdit ? assign : null}>
    <MonthCtx value={data.month}>
    <div className="flex h-full min-h-0 flex-col p-3 md:p-4 md:pl-0">
      <div className="flex min-h-0 flex-1 gap-4">
      <div className="relative flex min-w-0 flex-1 flex-col">
        <PlanHeader
          data={data}
          budgetId={budgetId}
          assign={canEdit ? <AssignMenu readyToAssign={data.summary.readyToAssign} categories={assignTargets} onManual={assignManually} onAuto={autoAssign} /> : null}
        />
        <div className="data-panel flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2.5 sm:px-4">
          <div className="flex max-w-full items-center gap-0.5 overflow-x-auto rounded-full bg-surface-2 p-1">
            {FILTERS.map((f) => {
              const count = f.key === "all" ? null : allCategories.filter(f.test).length;
              const active = filter === f.key;
              const alert = f.key === "overspent" && !!count;
              return (
                <button
                  key={f.key}
                  onClick={() => setFilter(f.key)}
                  aria-pressed={active}
                  className={cn(
                    "flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-[13px] font-medium transition-colors",
                    active ? "border-line bg-surface font-semibold text-ink" : "border-transparent text-ink-2 hover:bg-surface-3",
                    alert && "text-neg-soft-ink",
                  )}
                >
                  {alert && <AlertTriangle className="size-3.5" />}
                  {f.label}
                  {count !== null && count > 0 && (
                    <span
                      className={cn(
                        "tabular-nums",
                        alert
                          ? "rounded-full bg-neg px-1.5 text-[11px] font-bold leading-[18px] text-neg-ink"
                          : "text-[12px] text-ink-3",
                      )}
                    >
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="ml-auto flex items-center gap-1">
            <DropdownMenu>
              <DropdownMenuTrigger
                aria-label="View options"
                className="flex size-8 items-center justify-center rounded-full text-ink-3 transition-colors hover:bg-surface-3 hover:text-ink data-[state=open]:bg-surface-3"
              >
                <SlidersHorizontal aria-hidden="true" className="size-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-52 rounded-xl p-1">
                <DropdownMenuCheckboxItem
                  checked={showProgressBars}
                  onCheckedChange={toggleProgressBars}
                  indicator="end"
                  className="rounded-lg text-[13px]"
                >
                  <ChartBarDecreasing className="text-ink-3" />
                  Show progress bars
                </DropdownMenuCheckboxItem>
              </DropdownMenuContent>
            </DropdownMenu>
            {canEdit ? (
              <HistoryControls budgetId={budgetId} canEdit={canEdit} />
            ) : (
              <span className="rounded-full bg-surface-2 px-3 py-1 text-[13px] font-medium text-ink-3">
                Viewing {data.budget.owner.name}'s budget
              </span>
            )}
          </div>
        </div>

        <div className={cn("min-h-0 flex-1 overflow-auto", searchOpen && "pb-24")}>
          {/* Fixed layout: long category names truncate instead of widening the table. */}
          <table className="w-full table-fixed border-separate border-spacing-0 text-[14px]">
            <thead className="sticky top-0 z-10 bg-surface-2">
              <tr className="text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-3 [&>th]:border-b [&>th]:border-line">
                <th className="py-2.5 pl-3 text-left sm:pl-6">
                  <div className="flex items-center gap-2">
                    <button
                      className="flex items-center gap-2 uppercase"
                      onClick={() =>
                        setCollapsed(collapsed.size ? new Set() : new Set(data.groups.map((g) => g.id)))
                      }
                    >
                      <ChevronDown className={cn("size-4", collapsed.size && "-rotate-90")} />
                      Category
                    </button>
                    {canEdit && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            onClick={addGroup}
                            aria-label="Add group"
                            className="flex size-6 items-center justify-center rounded-full bg-surface-3 text-ink-2 transition-colors hover:bg-line hover:text-ink"
                          >
                            <Plus className="size-4" />
                          </button>
                        </TooltipTrigger>
                        <TooltipContent>Add group</TooltipContent>
                      </Tooltip>
                    )}
                  </div>
                </th>
                <th className="w-24 py-2.5 pr-3 text-right sm:w-36 sm:pr-4">Assigned</th>
                <th className="hidden w-32 py-2.5 pr-4 text-right sm:table-cell">Activity</th>
                <th className="w-28 py-2.5 pr-3 text-right sm:w-40 sm:pr-6">Available</th>
              </tr>
            </thead>
            <SortableLedger
              layout={data.groups.filter((g) => !g.isSystem).map((g) => ({ id: g.id, categoryIds: g.categories.map((c) => c.id) }))}
              onChange={reorder}
              disabled={!sortable}
            >
              {data.groups.map((g) => {
                const visible = g.categories.filter((c) => !c.hidden && test(c));
                if (narrowed && visible.length === 0) return null;
                return (
                  <GroupBody
                    key={g.id}
                    g={g}
                    visible={visible}
                    sortable={sortable && !g.isSystem}
                    canEdit={canEdit}
                    collapsed={!query && collapsed.has(g.id)}
                    onToggle={() => {
                      const next = new Set(collapsed);
                      if (next.has(g.id)) next.delete(g.id);
                      else next.add(g.id);
                      setCollapsed(next);
                    }}
                    onAddCategory={async () => {
                      const name = prompt(`New category in ${g.name}`);
                      if (!name) return;
                      await createCategoryAction({ data: { groupId: g.id, name } });
                      refresh();
                    }}
                    renderRow={(c, isSortable) => (
                      <CategoryRow
                        key={c.id}
                        c={c}
                        canEdit={canEdit}
                        sortable={isSortable}
                        selected={c.id === selectedId}
                        showProgressBars={showProgressBars}
                        onSelect={() => setSelectedId(c.id === selectedId ? null : c.id)}
                        onAssign={(amount) => assign(c, amount)}
                        onRename={async () => {
                          if (!canEdit || c.kind !== "NORMAL") return;
                          const name = prompt("Rename category", c.name);
                          if (!name || name === c.name) return;
                          await renameCategoryAction({ data: { categoryId: c.id, name } });
                          refresh();
                        }}
                      />
                    )}
                  />
                );
              })}
            </SortableLedger>
          </table>
          {narrowed && !allCategories.some((c) => !c.hidden && test(c)) && (
            <p className="py-16 text-center text-[15px] text-ink-3">No categories match this filter.</p>
          )}
        </div>
        </div>

      {searchOpen && (
        <FloatingBar className="w-[28rem] max-w-full gap-2 px-4">
          <Search className="size-4 shrink-0 text-surface/60" />
          <input
            ref={searchRef}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setSearch("");
                setSearchOpen(false);
              }
            }}
            placeholder="Filter categories"
            className="min-w-0 flex-1 bg-transparent font-semibold text-surface outline-none placeholder:font-normal placeholder:text-surface/50"
          />
          {query && (
            <span className="shrink-0 text-[13px] tabular-nums text-surface/60">
              {allCategories.filter((c) => !c.hidden && test(c)).length} found
            </span>
          )}
          <button
            onClick={() => {
              setSearch("");
              setSearchOpen(false);
            }}
            className="flex size-7 shrink-0 items-center justify-center rounded-lg text-surface/70 hover:bg-surface/15 hover:text-surface"
            aria-label="Close search"
          >
            <X className="size-4" />
          </button>
        </FloatingBar>
      )}
      </div>

      <Inspector data={data} selected={selected} onClose={() => setSelectedId(null)} />
      </div>
    </div>
    </MonthCtx>
    </FundContext>
    </CategoryLookupCtx>
    </CoverContext>
  );
}

function PlanHeader({ data, budgetId, assign }: { data: Data; budgetId: string; assign: React.ReactNode }) {
  const today = currentMonth();
  return (
    // Sits above the ledger, not beside the inspector: the month on the left, Ready to Assign
    // flush with the ledger's right edge, over the Available column it feeds.
    <header className="flex flex-col items-stretch gap-3 pb-3 pt-1 sm:flex-row sm:items-center sm:gap-4 sm:pb-4 sm:pl-2">
      <div className="min-w-0">
      <div className="flex min-w-0 items-center gap-1">
        <MonthArrow budgetId={budgetId} month={addMonths(data.month, -1)} disabled={data.month <= data.budget.firstMonth} dir="left" />
        <h1 className="page-title w-[8.5rem] shrink-0 text-center">
          {monthLabel(data.month).replace(/(\w{3})\w*/, "$1")}
        </h1>
        <MonthArrow budgetId={budgetId} month={addMonths(data.month, 1)} dir="right" />
        {data.month !== today && (
          <Link
            to="/b/$budgetId"
            params={{ budgetId }}
            search={{}}
            className="ml-2 rounded-full border border-line bg-surface px-3 py-1 text-[12px] font-semibold text-ink-2 transition-colors hover:text-ink"
          >
            Today
          </Link>
        )}
      </div>
      <SpendingVsLastMonth byDay={data.spending} month={data.month} className="ml-9 mt-1 max-sm:hidden" />
      </div>

      <div className="shrink-0 sm:ml-auto sm:min-w-[22rem]">
        <ReadyToAssignCard data={data} budgetId={budgetId} action={assign} />
      </div>
    </header>
  );
}

/**
 * Ready to Assign: a card tinted by state (green with money to assign, red when overassigned,
 * white when everything is assigned), a large amount, and the Assign button on the right. Anything that changed it unexpectedly (last month's overspending, uncategorized money)
 * is a small line under the amount, not a separate note on the page.
 */
function ReadyToAssignCard({ data, budgetId, action }: { data: Data; budgetId: string; action: React.ReactNode }) {
  const money = useMoney();
  const rta = data.summary.readyToAssign;
  const state = rta > 0 ? "pos" : rta === 0 ? "zero" : "neg";
  const label = state === "neg" ? "Overassigned" : state === "zero" ? "All money assigned" : "Ready to Assign";
  const overspent = data.summary.overspentLastMonth;
  const uncategorized = data.summary.uncategorized;

  return (
    <div
      className={cn(
        "flex items-center justify-between gap-6 rounded-panel border px-5 py-3.5",
        state === "pos" && "border-brand/25 bg-brand-soft",
        state === "zero" && "border-line bg-surface",
        state === "neg" && "border-neg/25 bg-neg-soft",
      )}
    >
      <div>
        <div
          className={cn(
            "text-[13px] font-semibold",
            state === "pos" && "text-brand-soft-ink",
            state === "zero" && "text-ink-3",
            state === "neg" && "text-neg-soft-ink",
          )}
        >
          {label}
        </div>
        <div
          className={cn(
            "figure-xl mt-1 tabular-nums",
            state === "pos" && "text-brand-strong",
            state === "zero" && "text-ink",
            state === "neg" && "text-neg",
          )}
        >
          <Amount cents={rta} />
        </div>
        {(overspent > 0 || uncategorized !== 0) && (
          <div className="mt-2 flex flex-col gap-0.5 text-[12px] text-ink-2">
            {overspent > 0 && (
              <span>
                <span className="font-medium tabular-nums text-neg">−{money(overspent)}</span> overspent in{" "}
                {monthLabel(addMonths(data.month, -1)).split(" ")[0]}
              </span>
            )}
            {uncategorized !== 0 && (
              <Link to="/b/$budgetId/accounts" params={{ budgetId }} className="underline-offset-2 hover:text-ink hover:underline">
                <span className="font-medium tabular-nums text-warn">{money(uncategorized)}</span> uncategorized
              </Link>
            )}
          </div>
        )}
      </div>
      {state === "pos" && action}
      {state === "zero" && <CircleCheck className="size-10 shrink-0 text-ink-3/60" strokeWidth={1.75} aria-hidden />}
      {state === "neg" && <Skull className="size-10 shrink-0 text-neg/70" strokeWidth={1.75} aria-hidden />}
    </div>
  );
}

function MonthArrow({
  budgetId,
  month,
  disabled,
  dir,
}: {
  budgetId: string;
  month: string;
  disabled?: boolean;
  dir: "left" | "right";
}) {
  const Icon = dir === "left" ? ChevronLeft : ChevronRight;
  const cls = "flex size-8 items-center justify-center rounded-lg text-ink-3";
  if (disabled) return <span className={cn(cls, "opacity-25")}><Icon className="size-5" /></span>;
  return (
    <Link to="/b/$budgetId" params={{ budgetId }} search={{ month }} className={cn(cls, "transition-colors hover:bg-surface-3 hover:text-ink")} aria-label={dir === "left" ? "Previous month" : "Next month"}>
      <Icon className="size-5" />
    </Link>
  );
}

const MonthCtx = createContext<string>(currentMonth());

/** Reorder groups/categories in the view to match an optimistic layout. */
function applyLayout(data: Data, layout: Layout | null): Data {
  if (!layout) return data;
  const cats = new Map(data.groups.flatMap((g) => g.categories.map((c) => [c.id, c])));
  const groups = new Map(data.groups.map((g) => [g.id, g]));
  const ordered = layout.flatMap((l) => {
    const g = groups.get(l.id);
    if (!g) return [];
    const categories = l.categoryIds.flatMap((id) => (cats.has(id) ? [cats.get(id)!] : []));
    return [
      {
        ...g,
        categories,
        assigned: categories.reduce((x, c) => x + c.assigned, 0),
        activity: categories.reduce((x, c) => x + c.activity, 0),
        available: categories.reduce((x, c) => x + c.available, 0),
      },
    ];
  });
  return { ...data, groups: [...data.groups.filter((g) => g.isSystem), ...ordered] };
}

/**
 * The row being dragged stays in the table and moves with the pointer: a lighter, rounded band with
 * its bottom border hidden, while the other rows slide around it.
 */
const DRAGGING_ROW =
  "z-[5] cursor-grabbing [&>td]:!border-transparent [&>td]:!bg-surface-3 [&>td:first-child]:rounded-l-xl [&>td:last-child]:rounded-r-xl";

function GroupBody({
  g,
  visible,
  sortable,
  canEdit,
  collapsed,
  onToggle,
  onAddCategory,
  renderRow,
}: {
  g: Group;
  visible: Category[];
  sortable: boolean;
  canEdit: boolean;
  collapsed: boolean;
  onToggle: () => void;
  onAddCategory: () => void;
  renderRow: (c: Category, sortable: boolean) => React.ReactNode;
}) {
  const money = useMoney();
  const drag = useActiveDrag();
  const live = useLiveLayout();
  const { setNodeRef, handle, style, isDragging } = useSortableGroup(g.id, !sortable);
  // While dragging a category across groups, render the live membership.
  const all = useCategoryLookup();
  const liveIds = live?.find((l) => l.id === g.id)?.categoryIds.filter((id) => !all.get(id)?.hidden);
  const rows = sortable && liveIds && drag?.kind === "category" ? liveIds : visible.map((c) => c.id);
  const hideRows = collapsed || drag?.kind === "group";

  return (
    <tbody ref={setNodeRef} style={style} className={cn(isDragging && "relative z-[5]")}>
      <tr
        {...handle}
        aria-label={sortable ? `${g.name} group. Press Space to reorder.` : undefined}
        className={cn(
          "group/header select-none [&>td]:border-b [&>td]:border-line [&>td]:bg-surface-2",
          sortable && "cursor-grab active:cursor-grabbing",
          isDragging && "cursor-grabbing [&>td]:!bg-surface-3",
        )}
      >
        <td className="py-2 pl-1.5 font-semibold">
          <div className="flex items-center gap-1">
            <span className="w-1 sm:w-5" />
            <button
              onClick={onToggle}
              className="rounded p-0.5 text-ink-3 hover:bg-surface-3"
              aria-label={collapsed ? "Expand" : "Collapse"}
            >
              <ChevronDown className={cn("size-5 transition-transform", collapsed && "-rotate-90")} />
            </button>
            <span className="ml-1 min-w-0 truncate">{g.name}</span>
            {canEdit && !g.isSystem && (
              <button
                title="Add category"
                className="ml-1 text-brand opacity-0 transition-opacity hover:text-brand-strong focus-visible:opacity-100 group-hover/header:opacity-100 pointer-coarse:opacity-100"
                onClick={onAddCategory}
              >
                <PlusCircle className="size-[18px]" />
              </button>
            )}
          </div>
        </td>
        <td className="py-2 pr-3 text-right font-semibold tabular-nums sm:pr-4">{money(g.assigned)}</td>
        <td className="hidden py-2 pr-4 text-right font-semibold tabular-nums sm:table-cell">{money(g.activity)}</td>
        <td className="py-2 pr-3 text-right font-semibold tabular-nums sm:pr-6">{money(g.available)}</td>
      </tr>
      {!hideRows && (
        <CategoryList ids={rows}>
          {rows.map((id) => {
            const c = all.get(id);
            return c ? renderRow(c, sortable) : null;
          })}
        </CategoryList>
      )}
    </tbody>
  );
}

const CategoryLookupCtx = createContext<Map<string, Category>>(new Map());
const useCategoryLookup = () => use(CategoryLookupCtx);

function CategoryRow({
  c,
  canEdit,
  sortable,
  selected,
  showProgressBars,
  onSelect,
  onAssign,
  onRename,
}: {
  c: Category;
  canEdit: boolean;
  sortable: boolean;
  selected: boolean;
  showProgressBars: boolean;
  onSelect: () => void;
  onAssign: (amount: number) => void;
  onRename: () => void;
}) {
  const money = useMoney();
  const demo = useDemoMode();
  const { setNodeRef, handle, style, isDragging } = useSortableCategory(c.id, !sortable);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const startEdit = () => {
    if (!canEdit) return;
    setDraft(centsToInput(c.assigned));
    setEditing(true);
    requestAnimationFrame(() => inputRef.current?.select());
  };

  const commit = () => {
    setEditing(false);
    const cents = parseMoney(draft);
    if (cents === null) return toast.error("That amount didn't parse. Try 120 or 100+20.");
    onAssign(cents);
  };

  const viewMonth = use(MonthCtx);
  const t = c.target ? evaluateTarget(c.target as TargetSpec, viewMonth, c, money) : null;
  // Without a target, the row only reports spending state. With one, it reports funding.
  const spent = Math.max(0, -c.activity);
  const status = t
    ? t.label
    : c.available < 0
      ? "Overspent"
      : spent > 0 && c.available === 0
        ? "Fully spent"
        : null;
  // With no target, show how much of this month's spending money is still available.
  const bar = c.available < 0
    ? { pct: 100, tone: c.cashOverspent > 0 ? "neg" : "warn", label: null }
    : t
      ? { pct: t.progress * 100, tone: t.remaining > 0 ? "warn" : "brand", label: "Funding progress" }
      : c.kind === "NORMAL" && c.available + spent > 0
        ? { pct: (c.available / (c.available + spent)) * 100, tone: "brand", label: "Money remaining" }
        : null;

  return (
    <tr
      {...handle}
      ref={(el) => {
        setNodeRef(el);
        handle.ref?.(el);
      }}
      style={style}
      onClick={onSelect}
      aria-label={sortable ? `${c.name}. Press Space to reorder.` : undefined}
      className={cn(
        "group/row relative cursor-pointer select-none bg-surface transition-colors [&>td]:border-b [&>td]:border-line last:[&>td]:border-b-0",
        selected ? "bg-brand-soft" : "hover:bg-surface-2/60",
        isDragging && DRAGGING_ROW,
      )}
    >
      <td className={cn("pl-1.5 pr-2 sm:pr-4", showProgressBars ? "py-2.5" : "py-2 pointer-fine:py-1.5")}>
        <div className="flex items-center">
          <span className="w-1 sm:w-5" />
          <div className={cn("min-w-0 flex-1 pl-7 sm:pl-8", showProgressBars && "flex min-h-[33px] flex-col justify-center gap-2")}>
            <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 leading-5 max-sm:flex-col max-sm:items-start">
              <span onDoubleClick={onRename} title={c.name} className="min-w-0 max-w-full truncate font-medium">
                {c.name}
              </span>
              {status && (
                <span className={cn("shrink-0 whitespace-nowrap text-[12px] font-medium", t && t.remaining > 0 && c.available >= 0 ? "text-warn" : "text-ink-3")}>
                  {status}
                </span>
              )}
            </div>
            {showProgressBars && bar && (
              <div
                className="h-[5px] shrink-0 overflow-hidden rounded-full bg-surface-3"
                role={bar.label ? "progressbar" : undefined}
                aria-label={bar.label ? `${bar.label}: ${c.name}` : undefined}
                aria-valuenow={bar.label ? Math.round(bar.pct) : undefined}
                title={bar.label ? `${bar.label}: ${Math.round(bar.pct)}%` : undefined}
                aria-hidden={bar.label ? undefined : true}
              >
                <div
                  className={cn(
                    "h-full rounded-full transition-[width] duration-200",
                    bar.tone === "neg" ? "bg-neg" : bar.tone === "warn" ? "bg-warn" : "bg-brand",
                  )}
                  style={{ width: `${bar.pct}%` }}
                />
              </div>
            )}
          </div>
        </div>
      </td>
      <td className="py-2 pr-3 text-right sm:pr-4 pointer-fine:py-1" onClick={(e) => e.stopPropagation()}>
        {editing ? (
          <MoneyInput
            ref={inputRef}
            autoFocus
            inputMode="decimal"
            className="-mr-[9px] w-24 rounded-md border border-brand bg-surface px-2 py-1 text-right tabular-nums outline-none ring-2 ring-brand/20"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              keepValueOnOperator(e, setDraft);
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              if (e.key === "Escape") setEditing(false);
            }}
          />
        ) : (
          <button
            disabled={!canEdit || demo}
            title={demo ? "Turn off Demo mode to edit amounts" : undefined}
            onClick={startEdit}
            className="-mr-[9px] w-24 rounded-md border border-transparent px-2 py-1 text-right tabular-nums hover:border-line disabled:hover:border-transparent"
          >
            {money(c.assigned)}
          </button>
        )}
      </td>
      <td className="hidden py-2 pr-4 text-right tabular-nums text-ink-2 sm:table-cell pointer-fine:py-1" onClick={(e) => e.stopPropagation()}>
        {c.kind === "NORMAL" && c.activity !== 0 ? <ActivityPopover c={c} /> : money(c.activity)}
      </td>
      <td className="py-2 pr-3 text-right sm:pr-6 pointer-fine:py-1">
        <div className="-mr-2">
          <AvailablePill c={c} />
        </div>
      </td>
    </tr>
  );
}

type ActivityRow = Awaited<ReturnType<typeof listCategoryActivityAction>>[number];

/** Activity amount; clicking it lists the transactions that make it up this month. */
function ActivityPopover({ c }: { c: Category }) {
  const money = useMoney();
  const month = use(MonthCtx);
  const { budgetId } = Route.useParams();
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<ActivityRow[] | null>(null);

  const onOpenChange = (o: boolean) => {
    setOpen(o);
    if (!o) return;
    setRows(null);
    listCategoryActivityAction({ data: { budgetId, categoryId: c.id, month } })
      .then(setRows)
      .catch(() => {
        setOpen(false);
        toast.error("Couldn't load the transactions.");
      });
  };
  const total = rows?.reduce((s, r) => s + r.amount, 0) ?? 0;
  const day = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <button
          className={cn(
            "-mr-2 rounded-lg px-2 py-1 tabular-nums underline-offset-4 transition-colors hover:bg-surface-3 hover:text-ink",
            open && "bg-surface-3 text-ink",
          )}
        >
          {money(c.activity)}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[30rem] max-w-[calc(100vw-2rem)] overflow-hidden">
        <div className="flex items-baseline justify-between gap-4 border-b border-line px-4 py-3">
          <div className="min-w-0">
            <div className="truncate text-[14px] font-semibold">{c.name}</div>
            <div className="text-[12px] text-ink-3">Activity in {monthLabel(month)}</div>
          </div>
          {rows && (
            <div className="shrink-0 text-[12px] text-ink-3">
              {rows.length} transaction{rows.length === 1 ? "" : "s"}
            </div>
          )}
        </div>
        {rows === null ? (
          <div className="px-4 py-8 text-center text-[13px] text-ink-3">Loading…</div>
        ) : rows.length === 0 ? (
          <div className="px-4 py-8 text-center text-[13px] text-ink-3">No transactions.</div>
        ) : (
          <>
            <div className="max-h-80 overflow-y-auto">
              {rows.map((r, i) => (
                <Link
                  key={`${r.id}-${i}`}
                  to="/b/$budgetId/accounts/$accountId"
                  params={{ budgetId, accountId: r.accountId }}
                  className="flex items-center gap-3 border-b border-line px-4 py-2 text-left text-[13px] last:border-b-0 hover:bg-surface-2"
                >
                  <span className="w-12 shrink-0 tabular-nums text-ink-3">{day(r.date)}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-ink">{r.payee ?? "No payee"}</span>
                    <span className="block truncate text-[12px] text-ink-3">
                      {r.account}
                      {r.memo ? ` · ${r.memo}` : ""}
                    </span>
                  </span>
                  <span className={cn("shrink-0 tabular-nums", r.amount > 0 ? "text-brand-strong" : "text-ink")}>
                    {money(r.amount)}
                  </span>
                </Link>
              ))}
            </div>
            <div className="flex items-center justify-between border-t border-line bg-surface-2 px-4 py-2.5 text-[13px] font-semibold">
              <span>Total</span>
              <span className="tabular-nums">{money(total)}</span>
            </div>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}

type CoverCtx = {
  sources: CoverSource[];
  cover: (target: Category, source: CoverSource, amount: number) => unknown;
} | null;
const CoverContext = createContext<CoverCtx>(null);

/** Available pill; when overspent and editable, clicking it opens "Cover overspending". */
function AvailablePill({ c, large }: { c: Category; large?: boolean }) {
  const ctx = use(CoverContext);
  const [open, setOpen] = useState(false);
  const pill = <AvailablePillView c={c} large={large} interactive={!!ctx && c.available < 0} />;
  if (!ctx || c.available >= 0) return pill;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild onClick={(e) => e.stopPropagation()}>
        {pill}
      </PopoverTrigger>
      <PopoverContent align="end" onClick={(e) => e.stopPropagation()}>
        <CoverOverspending
          categoryName={c.name}
          shortfall={-c.available}
          sources={ctx.sources.filter((s) => s.id !== c.id)}
          onCover={(source, amount) => {
            setOpen(false);
            ctx.cover(c, source, amount);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

function AvailablePillView({
  c,
  large,
  interactive,
  ...rest
}: { c: Category; large?: boolean; interactive?: boolean } & React.ComponentProps<"button">) {
  const money = useMoney();
  const v = c.available;
  const Tag = interactive ? "button" : "span";
  return (
    <Tag
      {...(interactive ? rest : {})}
      title={
        v < 0
          ? c.cashOverspent > 0
            ? "Cash overspending: comes out of next month's Ready to Assign"
            : "Credit overspending: becomes card debt"
          : undefined
      }
      className={cn(
        "inline-flex items-center gap-1.5 tabular-nums",
        large ? "rounded-full px-4 py-1.5 text-[19px] font-bold" : "rounded-full px-2 py-0.5 text-[14px] font-semibold",
        v > 0 && "bg-pos text-pos-ink",
        v === 0 && (large ? "bg-surface-3 text-ink-3" : "text-ink-3"),
        v < 0 && (c.cashOverspent > 0 ? "bg-neg text-neg-ink" : "bg-warn text-warn-ink"),
        interactive && "cursor-pointer transition-[filter,box-shadow] hover:brightness-110 data-[state=open]:brightness-110 hover:ring-4 data-[state=open]:ring-4",
        interactive && (c.cashOverspent > 0 ? "ring-neg/25" : "ring-warn/30"),
      )}
    >
      {v < 0 && <AlertTriangle className={large ? "size-5" : "size-4"} />}
      {v > 0 && c.activity < 0 && <CircleCheck className={large ? "size-5" : "size-4"} />}
      {money(v)}
    </Tag>
  );
}

function CoverButton({ c }: { c: Category }) {
  const ctx = use(CoverContext);
  const [open, setOpen] = useState(false);
  // In the side inspector it opens to the left; in the phone sheet there is no room for that.
  const wide = useMediaQuery("(min-width: 1280px)");
  if (!ctx) return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button className="mt-3 w-full rounded-lg bg-neg px-3 py-2 text-[14px] font-bold text-neg-ink transition-[filter] hover:brightness-110">
          Cover overspending
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" side={wide ? "left" : "bottom"}>
        <CoverOverspending
          categoryName={c.name}
          shortfall={-c.available}
          sources={ctx.sources.filter((s) => s.id !== c.id)}
          onCover={(source, amount) => {
            setOpen(false);
            ctx.cover(c, source, amount);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

function TargetCard({ c, month, canEdit }: { c: Category; month: string; canEdit: boolean }) {
  const money = useMoney();
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [lastId, setLastId] = useState(c.id);
  if (lastId !== c.id) {
    setLastId(c.id);
    setEditing(false);
  }
  const spec = c.target as TargetSpec | null;
  const t = spec ? evaluateTarget(spec, month, c, money) : null;
  const monthName = monthLabel(month).split(" ")[0];

  return (
    <Card>
      <div className="flex items-center justify-between">
        <span className="text-[15px] font-bold">Target</span>
        {spec && !editing && canEdit && (
          <button onClick={() => setEditing(true)} className="text-[13px] font-semibold text-brand hover:underline">
            Edit
          </button>
        )}
      </div>
      <div className="mt-4">
        {editing ? (
          <TargetEditor
            categoryId={c.id}
            target={spec}
            canEdit={canEdit}
            onCancel={() => setEditing(false)}
            onSaved={() => {
              setEditing(false);
              router.invalidate();
            }}
          />
        ) : spec && t ? (
          <div className="space-y-4">
            <p className="text-[14px] font-medium">{t.summary}</p>
            <div>
              <div className="h-2 overflow-hidden rounded-full bg-surface-3">
                <div
                  className={cn("h-full rounded-full", t.remaining > 0 ? "bg-warn" : "bg-brand")}
                  style={{ width: `${t.progress * 100}%` }}
                />
              </div>
              <div className="mt-2 flex justify-between text-[12px] text-ink-3">
                <span>{Math.round(t.progress * 100)}% funded</span>
                <span>{t.remaining > 0 ? `${money(t.remaining)} to go` : "Target met"}</span>
              </div>
            </div>
            <div className="space-y-2 border-t border-line pt-3 text-[14px]">
              <Line label={`Needed in ${monthName}`} value={t.needed} />
              <Line label="Assigned so far" value={c.assigned} />
            </div>
            {canEdit && t.remaining > 0 && <FundTargetButton c={c} amount={t.remaining} />}
          </div>
        ) : canEdit ? (
          <div className="text-center">
            <p className="text-[13px] text-ink-3">How much do you need for {c.name}?</p>
            <button
              onClick={() => setEditing(true)}
              className="mt-3 w-full rounded-lg bg-brand-soft px-3 py-2 text-[14px] font-bold text-brand-soft-ink transition-colors hover:brightness-110"
            >
              Create target
            </button>
          </div>
        ) : (
          <p className="text-[13px] text-ink-3">No target.</p>
        )}
      </div>
    </Card>
  );
}

const FundContext = createContext<((c: Category, amount: number) => unknown) | null>(null);

function FundTargetButton({ c, amount }: { c: Category; amount: number }) {
  const money = useMoney();
  const fund = use(FundContext);
  if (!fund) return null;
  return (
    <button
      onClick={() => fund(c, c.assigned + amount)}
      className="w-full rounded-lg bg-brand px-3 py-2 text-[14px] font-bold text-brand-ink transition-[filter] hover:brightness-110"
    >
      Assign {money(amount)}
    </button>
  );
}

/**
 * Category details or the month summary. A side column on wide screens; below `xl` a selected
 * category opens the same content in a bottom sheet.
 */
function Inspector({ data, selected, onClose }: { data: Data; selected: Category | null; onClose: () => void }) {
  const wide = useMediaQuery("(min-width: 1280px)");
  return (
    <>
      <aside className="hidden w-[360px] shrink-0 overflow-y-auto xl:block">
        <InspectorContent data={data} selected={selected} onClose={onClose} />
      </aside>
      {!wide && (
        <Sheet open={!!selected} onOpenChange={(o) => !o && onClose()}>
          <SheetContent
            side="bottom"
            showCloseButton={false}
            aria-describedby={undefined}
            className="max-h-[85svh] gap-0 overflow-y-auto rounded-t-panel bg-page p-4 pb-[max(1rem,env(safe-area-inset-bottom))] xl:hidden"
          >
            <SheetTitle className="sr-only">{selected?.name ?? "Category"}</SheetTitle>
            {selected && <InspectorContent data={data} selected={selected} onClose={onClose} />}
          </SheetContent>
        </Sheet>
      )}
    </>
  );
}

function InspectorContent({ data, selected, onClose }: { data: Data; selected: Category | null; onClose: () => void }) {
  const money = useMoney();
  const monthName = monthLabel(data.month).split(" ")[0];
  const shortfalls = data.groups.flatMap((g) => g.categories).filter((c) => c.available < 0);

  return (
    <>
      {selected ? (
        <div className="space-y-4">
          <div className="flex items-start justify-between gap-3">
            <h2 className="section-title px-1">{selected.name}</h2>
            <button onClick={onClose} className="rounded-lg p-1.5 text-ink-3 hover:bg-surface-3" aria-label="Close">
              <X className="size-5" />
            </button>
          </div>
          <Card>
            <div className="flex items-center justify-between">
              <span className="text-[15px] font-bold">Available Balance</span>
              <AvailablePill c={selected} large />
            </div>
            <div className="mt-4 space-y-2.5 border-t border-line pt-4 text-[14px]">
              <Line label="Left over from last month" value={selected.carryover} />
              <Line label={`Assigned in ${monthName}`} value={selected.assigned} signed />
              <Line label="Activity" value={selected.activity} signed />
            </div>
            {selected.available < 0 && (
              <div className="mt-4 rounded-xl bg-neg-soft p-3 text-[14px] font-medium text-neg-soft-ink">
                <p>
                  {selected.cashOverspent > 0
                    ? `Overspent by ${money(-selected.available)}. Cover it, or it comes out of next month's Ready to Assign.`
                    : `Overspent on credit by ${money(-selected.available)}. Cover it, or it becomes card debt.`}
                </p>
                <CoverButton c={selected} />
              </div>
            )}
          </Card>
          {selected.kind === "NORMAL" && (
            <>
              <SpendingHistoryCard history={selected.spendingHistory} />
              <TargetCard c={selected} month={data.month} canEdit={data.budget.canEdit} />
            </>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {shortfalls.length > 0 && (
            <Card>
              <div className="text-[15px] font-bold text-neg">Needs attention</div>
              <div className="mt-3 space-y-2">
                {shortfalls.map((c) => (
                  <div key={c.id} className="flex items-center justify-between text-[14px]">
                    <span>{c.name}</span>
                    <AvailablePill c={c} />
                  </div>
                ))}
              </div>
            </Card>
          )}
          <Card>
            <div className="text-[15px] font-bold">{monthLabel(data.month)} Summary</div>
            <div className="mt-4 space-y-2.5 text-[14px]">
              <Line label="Income" value={data.summary.income} signed />
              <Line label="Assigned" value={data.summary.assigned} />
              <Line label="Activity" value={data.summary.activity} signed />
              {data.summary.overspentLastMonth > 0 && (
                <Line label="Overspent last month" value={-data.summary.overspentLastMonth} signed />
              )}
            </div>
            <div className="mt-4 flex items-center justify-between border-t border-line pt-4 text-[16px] font-bold">
              <span>Ready to Assign</span>
              <span className="tabular-nums">{money(data.summary.readyToAssign)}</span>
            </div>
          </Card>
          {data.month === currentMonth() && data.summary.assignedInFuture.length > 0 && (
            <FutureAssignedCard budgetId={data.budget.id} months={data.summary.assignedInFuture} />
          )}
        </div>
      )}
    </>
  );
}

function SpendingHistoryCard({ history }: { history: Category["spendingHistory"] }) {
  return (
    <DataPanel>
      <DataPanelHeader title="Spending history" />
      <DataPanelBody className="space-y-2.5 text-sm">
        {history ? (
          <>
            <Line label={`Spent in ${monthLabel(history.lastMonth)}`} value={history.lastSpent} />
            {history.recent.months > 1 && (
              <Line label={`Monthly avg. · last ${history.recent.months} months`} value={history.recent.average} />
            )}
            {history.longer.months > history.recent.months && (
              <Line label={`Monthly avg. · last ${history.longer.months} months`} value={history.longer.average} />
            )}
          </>
        ) : (
          <p className="text-ink-3">No spending or assignments in prior months.</p>
        )}
      </DataPanelBody>
    </DataPanel>
  );
}

function FutureAssignedCard({ budgetId, months }: { budgetId: string; months: { month: string; amount: number }[] }) {
  const money = useMoney();
  const [open, setOpen] = useState(true);
  const total = months.reduce((s, m) => s + m.amount, 0);
  const yearAway = addMonths(currentMonth(), 12);
  return (
    <Card>
      <button onClick={() => setOpen((o) => !o)} className="flex w-full items-center justify-between text-[15px] font-bold">
        <span className="flex items-center gap-1.5">
          Assigned in Future Months
          <ChevronDown className={cn("size-4 transition-transform", !open && "-rotate-90")} />
        </span>
        <span className="tabular-nums text-ink-3">{money(total)}</span>
      </button>
      {open && (
        <div className="mt-4 space-y-2.5 border-t border-line pt-4 text-[14px]">
          {months.map((m) => {
            const label = monthLabel(m.month);
            return (
              <Link
                key={m.month}
                to="/b/$budgetId"
                params={{ budgetId }}
                search={{ month: m.month }}
                className="flex items-center justify-between rounded-md hover:text-brand"
              >
                <span className="flex items-center gap-2">
                  <Clock className="size-4 text-brand" />
                  {m.month < yearAway ? label.split(" ")[0] : label}
                </span>
                <span className="font-semibold tabular-nums">{money(m.amount)}</span>
              </Link>
            );
          })}
        </div>
      )}
    </Card>
  );
}

function Card({ children }: { children: React.ReactNode }) {
  return <div className="card p-4 sm:p-6">{children}</div>;
}

function Line({ label, value, signed }: { label: string; value: number; signed?: boolean }) {
  const money = useMoney();
  return (
    <div className="flex items-center justify-between">
      <span className="text-ink-3">{label}</span>
      <span className="font-semibold tabular-nums">
        {signed && value > 0 ? "+" : ""}
        {money(value)}
      </span>
    </div>
  );
}
