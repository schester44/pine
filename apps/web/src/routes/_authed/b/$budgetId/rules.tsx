import { MoneyText } from "@/components/budget/demo-mode";
import { createFileRoute, getRouteApi, useRouter } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { closestCenter, DndContext, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { arrayMove, SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ArrowRight, GripVertical, MoreHorizontal, Plus, Search } from "lucide-react";
import type { RuleSpec } from "@pine/budget";
import {
  applyRuleAction,
  deleteRuleAction,
  getRegisterOptionsAction,
  listRulesAction,
  reorderRulesAction,
  setRuleEnabledAction,
} from "@/entities/budget/actions";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { describeCondition, RuleEditor, type RuleDraft } from "@/components/budget/rule-editor";
import { cn } from "@/lib/utils";
import z from "zod";

const budgetRoute = getRouteApi("/_authed/b/$budgetId");

export const Route = createFileRoute("/_authed/b/$budgetId/rules")({
  // `new=<payeeId>` opens the editor with "payee is …" filled in (from the register).
  validateSearch: z.object({ new: z.string().optional() }),
  loader: async ({ params }) => {
    const [list, options] = await Promise.all([
      listRulesAction({ data: { budgetId: params.budgetId } }),
      getRegisterOptionsAction({ data: { budgetId: params.budgetId } }),
    ]);
    return { ...list, options };
  },
  component: RulesPage,
});

function RulesPage() {
  const { rules: serverRules, names, options } = Route.useLoaderData();
  const { budgetId } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const { budget, accounts } = budgetRoute.useLoaderData();
  const canEdit = budget?.isMine ?? false;
  const router = useRouter();
  const [order, setOrder] = useState<string[] | null>(null);
  const [filter, setFilter] = useState("");
  const [editing, setEditing] = useState<RuleDraft | null>(() =>
    search.new ? { match: "all", enabled: true, conditions: [{ field: "payee", op: "is", value: search.new }], actions: {} } : null,
  );

  const rules = useMemo(() => {
    if (!order) return serverRules;
    const byId = new Map(serverRules.map((r) => [r.id, r]));
    return order.map((id) => byId.get(id)).filter(Boolean) as RuleSpec[];
  }, [serverRules, order]);

  const allNames = useMemo(
    () => ({
      payee: (id: string) => names.payees[id] ?? options.payees.find((p) => p.id === id)?.name ?? "(deleted payee)",
      account: (id: string) => names.accounts[id] ?? accounts.find((a) => a.id === id)?.name ?? "(deleted account)",
      category: (id: string) => names.categories[id]?.name ?? "(deleted category)",
    }),
    [names, options, accounts],
  );

  const visible = filter
    ? rules.filter((r) => ruleText(r, allNames).toLowerCase().includes(filter.toLowerCase()))
    : rules;

  const reload = async () => {
    await router.invalidate();
    setOrder(null);
  };

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const onDragEnd = async (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const ids = rules.map((r) => r.id);
    const next = arrayMove(ids, ids.indexOf(String(e.active.id)), ids.indexOf(String(e.over.id)));
    setOrder(next);
    try {
      await reorderRulesAction({ data: { budgetId, ids: next } });
      await reload();
    } catch (err) {
      setOrder(null);
      toast.error(err instanceof Error ? err.message : "Failed to reorder");
    }
  };

  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    try {
      await fn();
      if (ok) toast.success(ok);
      await reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col p-3 md:p-4 md:pl-0">
      <header className="px-2 pb-5 pt-3">
        <h1 className="page-title">Rules</h1>
        <p className="page-subtitle mt-1 max-w-3xl">
          Rules run on imported transactions and when you enter a payee, before learned suggestions. They're checked top to bottom
          and, for each field, the first matching rule wins, so put specific rules (7-Eleven over $20 → Gas) above general ones
          (7-Eleven → Gas Station). Drag to reorder.
        </p>
      </header>
      <div className="card flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex h-16 items-center gap-2 border-b border-line px-5">
        {canEdit && (
          <button
            onClick={() => setEditing({ match: "all", enabled: true, conditions: [{ field: "payee", op: "is", value: options.payees[0]?.id ?? "" }], actions: {} })}
            className="flex h-9 items-center gap-1.5 rounded-full bg-brand px-4 text-[13px] font-semibold text-brand-ink hover:brightness-110"
          >
            <Plus className="size-4" strokeWidth={2.5} /> New rule
          </button>
        )}
        <div className="ml-auto" />
        <label className="flex h-9 w-64 items-center gap-2 rounded-full bg-surface px-3.5 ring-1 ring-line focus-within:ring-brand">
          <Search className="size-4 text-ink-3" />
          <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter rules" className="w-full bg-transparent text-[13px] outline-none placeholder:text-ink-3" />
        </label>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {rules.length === 0 ? (
          <div className="py-20 text-center">
            <div className="text-[15px] font-semibold">No rules yet</div>
            <div className="mt-1 text-[13px] text-ink-3">
              Learned matching handles most payees. Add a rule when it can't, e.g. one payee that belongs in two categories by amount.
            </div>
          </div>
        ) : (
          <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={[restrictToVerticalAxis]} onDragEnd={onDragEnd}>
            <SortableContext items={visible.map((r) => r.id)} strategy={verticalListSortingStrategy}>
              {visible.map((r, i) => (
                <RuleRow
                  key={r.id}
                  rule={r}
                  index={rules.indexOf(r) + 1}
                  names={allNames}
                  unusableCategory={!!(r.actions.categoryId && names.categories[r.actions.categoryId]?.unusable)}
                  canEdit={canEdit}
                  sortable={canEdit && !filter}
                  last={i === visible.length - 1}
                  onEdit={() => setEditing({ id: r.id, match: r.match, enabled: r.enabled, conditions: r.conditions, actions: r.actions })}
                  onToggle={() => act(() => setRuleEnabledAction({ data: { id: r.id, enabled: !r.enabled } }))}
                  onApply={() =>
                    act(async () => {
                      const res = await applyRuleAction({ data: { id: r.id } });
                      toast.success(`Applied to ${res.updated} transaction${res.updated === 1 ? "" : "s"}`);
                    })
                  }
                  onDelete={() => act(() => deleteRuleAction({ data: { id: r.id } }), "Rule deleted")}
                />
              ))}
            </SortableContext>
          </DndContext>
        )}
      </div>
      </div>
      <RuleEditor
        budgetId={budgetId}
        open={!!editing}
        initial={editing}
        options={options}
        accounts={accounts}
        onOpenChange={(o) => {
          if (!o) {
            setEditing(null);
            if (search.new) navigate({ search: {}, replace: true });
          }
        }}
        onSaved={reload}
      />
    </div>
  );
}

type AllNames = { payee: (id: string) => string; account: (id: string) => string; category: (id: string) => string };

function actionParts(r: RuleSpec, names: AllNames) {
  const a = r.actions;
  const out: Array<{ field: string; value: string }> = [];
  if (a.payeeId || a.payeeName) out.push({ field: "rename payee to", value: a.payeeId ? names.payee(a.payeeId) : a.payeeName! });
  if (a.categoryId) out.push({ field: "set category", value: names.category(a.categoryId) });
  if (a.memo) out.push({ field: "set memo", value: `“${a.memo}”` });
  if (a.flagColor) out.push({ field: "set flag", value: a.flagColor.toLowerCase() });
  return out;
}

function ruleText(r: RuleSpec, names: AllNames) {
  return [
    ...r.conditions.map((c) => Object.values(describeCondition(c, names)).join(" ")),
    ...actionParts(r, names).map((a) => `${a.field} ${a.value}`),
  ].join(" ");
}

function RuleRow({
  rule,
  index,
  names,
  unusableCategory,
  canEdit,
  sortable,
  last,
  onEdit,
  onToggle,
  onApply,
  onDelete,
}: {
  rule: RuleSpec;
  index: number;
  names: AllNames;
  unusableCategory: boolean;
  canEdit: boolean;
  sortable: boolean;
  last: boolean;
  onEdit: () => void;
  onToggle: () => void;
  onApply: () => void;
  onDelete: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: rule.id, disabled: !sortable });
  const chip = "inline-flex items-baseline gap-1 rounded-md bg-surface-2 px-2 py-1 text-[13px] ring-1 ring-line";
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        "group/rule flex items-center gap-4 border-b border-line bg-surface px-6 py-3.5",
        isDragging && "relative z-10 shadow-lg",
        !rule.enabled && "opacity-50",
        last && "border-b-0",
      )}
    >
      <button
        {...attributes}
        {...listeners}
        disabled={!sortable}
        className={cn("cursor-grab text-ink-3 opacity-0 group-hover/rule:opacity-100 disabled:cursor-default disabled:opacity-0")}
        aria-label="Drag to reorder"
      >
        <GripVertical className="size-4" />
      </button>
      <span className="w-6 text-right text-[12px] tabular-nums text-ink-3">{index}</span>
      <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
        {rule.conditions.map((c, i) => {
          const d = describeCondition(c, names);
          return (
            <span key={i} className={chip}>
              {i > 0 && <span className="text-ink-3">{rule.match === "any" ? "or" : "and"}</span>}
              <span className="text-brand">{d.field}</span>
              <span className="text-ink-3">{d.op}</span>
              <span className="font-semibold"><MoneyText>{d.value}</MoneyText></span>
            </span>
          );
        })}
      </div>
      <ArrowRight className="size-4 shrink-0 text-ink-3" />
      <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
        {actionParts(rule, names).map((a, i) => (
          <span key={i} className={cn(chip, a.field === "set category" && unusableCategory && "ring-neg/60")}>
            <span className="text-brand">{a.field}</span>
            <span className="font-semibold">{a.value}</span>
            {a.field === "set category" && unusableCategory && <span className="text-[11px] text-neg">hidden or deleted</span>}
          </span>
        ))}
      </div>
      {!rule.enabled && <span className="text-[12px] font-semibold text-ink-3">Disabled</span>}
      {canEdit && (
        <>
          <button onClick={onEdit} className="h-8 rounded-lg px-3 text-[13px] font-semibold text-ink-2 ring-1 ring-line hover:bg-surface-3">
            Edit
          </button>
          <DropdownMenu>
            <DropdownMenuTrigger className="flex size-8 items-center justify-center rounded-lg text-ink-3 hover:bg-surface-3" aria-label="Rule actions">
              <MoreHorizontal className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-52 rounded-xl p-1">
              <DropdownMenuItem onClick={onApply} className="rounded-lg text-[13px]">
                Apply to last 12 months
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onToggle} className="rounded-lg text-[13px]">
                {rule.enabled ? "Disable" : "Enable"}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onDelete} className="rounded-lg text-[13px] text-neg">
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
    </div>
  );
}
