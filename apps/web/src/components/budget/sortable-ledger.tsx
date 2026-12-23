import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  pointerWithin,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { restrictToFirstScrollableAncestor, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical } from "lucide-react";
import { createContext, use, useState } from "react";
import { cn } from "@/lib/utils";

/** Controls inside a draggable row keep working: a press on one of them never starts a drag. */
const INTERACTIVE = "button, input, textarea, select, a, [contenteditable], [data-no-drag]";

const rowActivator = (touch: boolean): typeof PointerSensor.activators => [
  {
    eventName: "onPointerDown",
    handler: ({ nativeEvent: e }, { onActivation }) => {
      if (!e.isPrimary || e.button !== 0) return false;
      if ((e.pointerType === "touch") !== touch) return false;
      if (e.target instanceof Element && e.target.closest(INTERACTIVE)) return false;
      onActivation?.({ event: e });
      return true;
    },
  },
];

/** Mouse and pen: drag after a few pixels of movement. */
class RowPointerSensor extends PointerSensor {
  static override activators = rowActivator(false);
}

/** Touch: drag only after a long press, so swiping the list still scrolls it. */
class RowTouchSensor extends PointerSensor {
  static override activators = rowActivator(true);
}

/** Display order: group ids, and category ids per group. */
export type Layout = Array<{ id: string; categoryIds: string[] }>;

const GROUP = "group:";
const CAT = "cat:";
export const groupKey = (id: string) => GROUP + id;
export const catKey = (id: string) => CAT + id;

type DragState = { kind: "group" | "category"; id: string } | null;
const DragCtx = createContext<DragState>(null);
export const useActiveDrag = () => use(DragCtx);

/**
 * Drag-and-drop for the category ledger. Groups reorder among groups; categories reorder within
 * a group or move to another group (drop onto a category or a group header).
 */
export function SortableLedger({
  layout,
  onChange,
  disabled,
  children,
}: {
  layout: Layout;
  onChange: (next: Layout) => void;
  disabled: boolean;
  children: React.ReactNode;
}) {
  const [active, setActive] = useState<DragState>(null);
  // Working copy while dragging a category across groups.
  const [draft, setDraft] = useState<Layout | null>(null);
  const current = draft ?? layout;

  const sensors = useSensors(
    useSensor(RowPointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(RowTouchSensor, { activationConstraint: { delay: 400, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  // Groups collide only with groups. Categories collide with categories, except that an empty
  // group's header accepts a category when the pointer is over it.
  const collision: CollisionDetection = (args) => {
    const isCat = String(args.active.id).startsWith(CAT);
    const byPrefix = (prefix: string) => args.droppableContainers.filter((c) => String(c.id).startsWith(prefix));
    if (!isCat) return closestCenter({ ...args, droppableContainers: byPrefix(GROUP) });
    const emptyGroups = byPrefix(GROUP).filter(
      (c) => current.find((g) => groupKey(g.id) === String(c.id))?.categoryIds.length === 0,
    );
    const inEmpty = pointerWithin({ ...args, droppableContainers: emptyGroups });
    if (inEmpty.length) return inEmpty;
    return closestCenter({ ...args, droppableContainers: byPrefix(CAT) });
  };

  const groupOfCategory = (l: Layout, id: string) => l.findIndex((g) => g.categoryIds.includes(id));

  const onDragStart = (e: DragStartEvent) => {
    const key = String(e.active.id);
    setActive(key.startsWith(GROUP) ? { kind: "group", id: key.slice(GROUP.length) } : { kind: "category", id: key.slice(CAT.length) });
    setDraft(layout);
  };

  // Moving a category into another group happens live, so the rows make room as you drag.
  const onDragOver = (e: DragOverEvent) => {
    if (!active || active.kind !== "category" || !e.over) return;
    const overKey = String(e.over.id);
    const l = draft ?? layout;
    const from = groupOfCategory(l, active.id);
    const to = overKey.startsWith(GROUP)
      ? l.findIndex((g) => g.id === overKey.slice(GROUP.length))
      : groupOfCategory(l, overKey.slice(CAT.length));
    if (from < 0 || to < 0 || from === to) return;

    const next = l.map((g) => ({ ...g, categoryIds: [...g.categoryIds] }));
    next[from]!.categoryIds = next[from]!.categoryIds.filter((id) => id !== active.id);
    const target = next[to]!.categoryIds;
    const overIndex = overKey.startsWith(CAT) ? target.indexOf(overKey.slice(CAT.length)) : 0;
    target.splice(overIndex < 0 ? target.length : overIndex, 0, active.id);
    setDraft(next);
  };

  const onDragEnd = (e: DragEndEvent) => {
    const l = draft ?? layout;
    setActive(null);
    setDraft(null);
    if (!active || !e.over) return;
    const overKey = String(e.over.id);

    let next = l;
    if (active.kind === "group" && overKey.startsWith(GROUP)) {
      const from = l.findIndex((g) => g.id === active.id);
      const to = l.findIndex((g) => g.id === overKey.slice(GROUP.length));
      if (from !== to) next = arrayMove(l, from, to);
    } else if (active.kind === "category" && overKey.startsWith(CAT)) {
      const gi = groupOfCategory(l, active.id);
      const ids = l[gi]!.categoryIds;
      const from = ids.indexOf(active.id);
      const to = ids.indexOf(overKey.slice(CAT.length));
      if (to >= 0 && from !== to) {
        next = l.map((g, i) => (i === gi ? { ...g, categoryIds: arrayMove(ids, from, to) } : g));
      }
    }

    if (JSON.stringify(next) !== JSON.stringify(layout)) onChange(next);
  };

  const onDragCancel = () => {
    setActive(null);
    setDraft(null);
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collision}
      modifiers={[restrictToVerticalAxis, restrictToFirstScrollableAncestor]}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={onDragCancel}
    >
      <DragCtx value={active}>
        <LayoutCtx value={disabled ? null : current}>
          <SortableContext items={current.map((g) => groupKey(g.id))} strategy={verticalListSortingStrategy}>
            {children}
          </SortableContext>
        </LayoutCtx>
      </DragCtx>
    </DndContext>
  );
}

const LayoutCtx = createContext<Layout | null>(null);
/** The live layout (includes in-progress cross-group moves). Null when sorting is disabled. */
export const useLiveLayout = () => use(LayoutCtx);

/**
 * Props that make a whole row the drag handle: pointer drags start anywhere except on controls
 * (see INTERACTIVE), and Space/Enter start a keyboard drag only when the row itself has focus.
 */
function rowHandle(
  s: ReturnType<typeof useSortable>,
  disabled: boolean,
): Partial<ReturnType<typeof useSortable>["attributes"]> & { ref?: (el: HTMLElement | null) => void } {
  if (disabled) return {};
  const { role: _role, ...attributes } = s.attributes;
  return { ref: s.setActivatorNodeRef, ...attributes, ...s.listeners };
}

/** Sortable wrapper for a group's <tbody>; spread `handle` on the group's header row. */
export function useSortableGroup(id: string, disabled: boolean) {
  const s = useSortable({ id: groupKey(id), disabled });
  return {
    ...s,
    handle: rowHandle(s, disabled),
    style: { transform: CSS.Translate.toString(s.transform), transition: s.transition } as React.CSSProperties,
  };
}

/** Sortable wrapper for a category <tr>; spread `handle` on the same row. */
export function useSortableCategory(id: string, disabled: boolean) {
  const s = useSortable({ id: catKey(id), disabled });
  return {
    ...s,
    handle: rowHandle(s, disabled),
    style: { transform: CSS.Translate.toString(s.transform), transition: s.transition } as React.CSSProperties,
  };
}

/** Context for a group's categories; wrap a group's category rows in this. */
export function CategoryList({ ids, children }: { ids: string[]; children: React.ReactNode }) {
  return (
    <SortableContext items={ids.map(catKey)} strategy={verticalListSortingStrategy}>
      {children}
    </SortableContext>
  );
}

export function DragHandle({
  listeners,
  attributes,
  label,
  className,
}: {
  listeners: ReturnType<typeof useSortable>["listeners"];
  attributes: ReturnType<typeof useSortable>["attributes"];
  label: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      {...attributes}
      {...listeners}
      onClick={(e) => e.stopPropagation()}
      className={cn(
        "flex h-7 w-5 cursor-grab touch-none items-center justify-center rounded text-ink-3 opacity-0 transition-opacity hover:bg-surface-3 hover:text-ink focus-visible:opacity-100 active:cursor-grabbing",
        className,
      )}
    >
      <GripVertical className="size-4" />
    </button>
  );
}
