import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
import type { RuleActions, RuleCondition } from "@pine/budget";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { createRuleAction, previewRuleAction, updateRuleAction, applyRuleAction } from "@/entities/budget/actions";
import type { getRegisterOptionsAction, listAccountsAction } from "@/entities/budget/actions";
import { centsToInput, money, parseMoney } from "@/lib/money";
import { MoneyInput, useMoney } from "@/components/budget/demo-mode";
import { cn } from "@/lib/utils";

type Options = Awaited<ReturnType<typeof getRegisterOptionsAction>>;
type Account = Awaited<ReturnType<typeof listAccountsAction>>[number];

export type RuleDraft = {
  id?: string;
  match: "all" | "any";
  enabled: boolean;
  conditions: RuleCondition[];
  actions: RuleActions;
};

export const FIELD_LABELS: Record<RuleCondition["field"], string> = {
  payee: "payee",
  description: "bank description",
  amount: "amount",
  direction: "direction",
  account: "account",
  importedCategory: "bank category",
};

const OPS: Record<RuleCondition["field"], Array<{ op: string; label: string }>> = {
  payee: [
    { op: "is", label: "is" },
    { op: "isNot", label: "is not" },
    { op: "contains", label: "contains" },
  ],
  description: [
    { op: "contains", label: "contains" },
    { op: "startsWith", label: "starts with" },
    { op: "is", label: "is" },
  ],
  amount: [
    { op: "gt", label: "is more than" },
    { op: "gte", label: "is at least" },
    { op: "lt", label: "is less than" },
    { op: "lte", label: "is at most" },
    { op: "eq", label: "is exactly" },
    { op: "approx", label: "is about" },
    { op: "between", label: "is between" },
  ],
  direction: [{ op: "is", label: "is" }],
  account: [
    { op: "is", label: "is" },
    { op: "isNot", label: "is not" },
  ],
  importedCategory: [{ op: "is", label: "is" }],
};

const OP_LABEL = Object.fromEntries(Object.entries(OPS).flatMap(([f, ops]) => ops.map((o) => [`${f}:${o.op}`, o.label])));

function defaultCondition(field: RuleCondition["field"], options: Options, accounts: Account[]): RuleCondition {
  switch (field) {
    case "payee":
      return { field, op: "is", value: options.payees[0]?.id ?? "" };
    case "description":
      return { field, op: "contains", value: "" };
    case "amount":
      return { field, op: "gt", value: 0 };
    case "direction":
      return { field, op: "is", value: "outflow" };
    case "account":
      return { field, op: "is", value: accounts[0]?.id ?? "" };
    case "importedCategory":
      return { field, op: "is", value: "" };
  }
}

/** One-line summary of a condition, e.g. "amount is more than $20.00". */
export function describeCondition(c: RuleCondition, names: { payee: (id: string) => string; account: (id: string) => string }) {
  const op = OP_LABEL[`${c.field}:${c.op}`] ?? c.op;
  let value: string;
  if (c.field === "payee") value = c.op === "contains" ? `“${c.value}”` : names.payee(c.value);
  else if (c.field === "account") value = names.account(c.value);
  else if (c.field === "amount") value = c.op === "between" ? `${money(c.value)} and ${money(c.value2)}` : money(c.value);
  else if (c.field === "direction") value = c.value;
  else value = `“${c.value}”`;
  return { field: FIELD_LABELS[c.field], op, value };
}

const inputCls =
  "h-8 rounded-md border border-line bg-surface px-2 text-[13px] outline-none focus:border-brand focus:ring-[3px] focus:ring-brand/20";

export function RuleEditor({
  budgetId,
  open,
  initial,
  options,
  accounts,
  onOpenChange,
  onSaved,
}: {
  budgetId: string;
  open: boolean;
  initial: RuleDraft | null;
  options: Options;
  accounts: Account[];
  onOpenChange: (o: boolean) => void;
  onSaved: () => void;
}) {
  const money = useMoney();
  const [draft, setDraft] = useState<RuleDraft | null>(initial);
  const [lastInitial, setLastInitial] = useState(initial);
  if (lastInitial !== initial) {
    setLastInitial(initial);
    setDraft(initial);
  }
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof previewRuleAction>> | null>(null);
  const [applyExisting, setApplyExisting] = useState(false);
  const [busy, setBusy] = useState(false);

  const payeeNames = useMemo(() => new Map(options.payees.map((p) => [p.id, p.name])), [options]);
  const sortedPayees = useMemo(() => [...options.payees].sort((a, b) => a.name.localeCompare(b.name)), [options]);

  // Live preview of matching transactions (last 12 months), debounced.
  const key = JSON.stringify(draft && { m: draft.match, c: draft.conditions, a: draft.actions });
  useEffect(() => {
    if (!open || !draft) return;
    const valid = draft.conditions.length > 0 && draft.conditions.every((c) => c.field !== "payee" || c.value);
    const t = setTimeout(() => {
      if (!valid) return setPreview(null);
      previewRuleAction({ data: { budgetId, rule: { match: draft.match, conditions: draft.conditions, actions: draft.actions } } })
        .then(setPreview)
        .catch(() => setPreview(null));
    }, 300);
    return () => clearTimeout(t);
    // `key` is the serialized draft; depending on it avoids re-running on every render.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [key, open, budgetId]);

  if (!draft) return null;
  const set = (patch: Partial<RuleDraft>) => setDraft({ ...draft, ...patch });
  const setCond = (i: number, c: RuleCondition) => set({ conditions: draft.conditions.map((x, j) => (j === i ? c : x)) });
  const setAction = (patch: Partial<RuleActions>) => set({ actions: { ...draft.actions, ...patch } });

  const save = async () => {
    const rule = { match: draft.match, enabled: draft.enabled, conditions: draft.conditions, actions: draft.actions };
    setBusy(true);
    try {
      let id = draft.id;
      if (id) await updateRuleAction({ data: { id, rule } });
      else id = (await createRuleAction({ data: { budgetId, rule } })).id;
      if (applyExisting) {
        const r = await applyRuleAction({ data: { id } });
        toast.success(`Rule saved and applied to ${r.updated} transaction${r.updated === 1 ? "" : "s"}`);
      } else toast.success("Rule saved");
      onOpenChange(false);
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save rule");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88vh] max-w-3xl overflow-hidden p-0 sm:max-w-3xl">
        <div className="flex max-h-[88vh] flex-col">
          <DialogHeader className="border-b border-line px-6 py-4">
            <DialogTitle>{draft.id ? "Edit rule" : "New rule"}</DialogTitle>
          </DialogHeader>
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
            <section className="space-y-2">
              <div className="flex items-center gap-2 text-[13px] font-semibold">
                If
                <select className={inputCls} value={draft.match} onChange={(e) => set({ match: e.target.value as "all" | "any" })}>
                  <option value="all">all</option>
                  <option value="any">any</option>
                </select>
                of these are true:
              </div>
              {draft.conditions.map((c, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2">
                  <select
                    className={cn(inputCls, "w-40")}
                    value={c.field}
                    onChange={(e) => setCond(i, defaultCondition(e.target.value as RuleCondition["field"], options, accounts))}
                  >
                    {Object.entries(FIELD_LABELS).map(([f, l]) => (
                      <option key={f} value={f}>
                        {l}
                      </option>
                    ))}
                  </select>
                  <select
                    className={cn(inputCls, "w-36")}
                    value={c.op}
                    onChange={(e) => {
                      const op = e.target.value;
                      if (c.field === "amount") setCond(i, op === "between" ? { ...c, op, value2: c.value } : ({ field: "amount", op, value: c.value } as RuleCondition));
                      else if (c.field === "payee" && (op === "contains") !== (c.op === "contains"))
                        setCond(i, op === "contains" ? { field: "payee", op: "contains", value: "" } : { field: "payee", op: op as "is", value: sortedPayees[0]?.id ?? "" });
                      else setCond(i, { ...c, op } as RuleCondition);
                    }}
                  >
                    {OPS[c.field].map((o) => (
                      <option key={o.op} value={o.op}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                  <ConditionValue c={c} onChange={(v) => setCond(i, v)} payees={sortedPayees} accounts={accounts} />
                  <button
                    type="button"
                    onClick={() => set({ conditions: draft.conditions.filter((_, j) => j !== i) })}
                    className="ml-auto rounded-md p-1.5 text-ink-3 hover:bg-neg-soft hover:text-neg"
                    aria-label="Remove condition"
                  >
                    <Trash2 className="size-4" />
                  </button>
                </div>
              ))}
              <button
                type="button"
                onClick={() => set({ conditions: [...draft.conditions, defaultCondition("amount", options, accounts)] })}
                className="flex items-center gap-1 rounded-md px-2 py-1 text-[12px] font-semibold text-brand hover:bg-brand-soft"
              >
                <Plus className="size-3.5" /> Add condition
              </button>
            </section>

            <section className="space-y-2">
              <div className="text-[13px] font-semibold">Then:</div>
              <ActionRow label="set category">
                <select
                  className={cn(inputCls, "w-72")}
                  value={draft.actions.categoryId ?? ""}
                  onChange={(e) => setAction({ categoryId: e.target.value || null })}
                >
                  <option value="">Don't change</option>
                  {options.categoryGroups.map((g) => (
                    <optgroup key={g.id} label={g.name}>
                      {g.categories.map((cat) => (
                        <option key={cat.id} value={cat.id}>
                          {cat.name}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </ActionRow>
              <ActionRow label="rename payee to">
                <input
                  className={cn(inputCls, "w-72")}
                  list="rule-payees"
                  value={draft.actions.payeeId ? (payeeNames.get(draft.actions.payeeId) ?? "") : (draft.actions.payeeName ?? "")}
                  placeholder="Don't change"
                  onChange={(e) => {
                    const v = e.target.value;
                    const hit = options.payees.find((p) => p.name === v);
                    setAction(hit ? { payeeId: hit.id, payeeName: null } : { payeeId: null, payeeName: v || null });
                  }}
                />
                <datalist id="rule-payees">
                  {sortedPayees.map((p) => (
                    <option key={p.id} value={p.name} />
                  ))}
                </datalist>
              </ActionRow>
              <ActionRow label="set memo">
                <input
                  className={cn(inputCls, "w-72")}
                  value={draft.actions.memo ?? ""}
                  placeholder="Don't change"
                  onChange={(e) => setAction({ memo: e.target.value || null })}
                />
              </ActionRow>
              <ActionRow label="set flag">
                <select
                  className={cn(inputCls, "w-40")}
                  value={draft.actions.flagColor ?? ""}
                  onChange={(e) => setAction({ flagColor: (e.target.value || null) as RuleActions["flagColor"] })}
                >
                  <option value="">Don't change</option>
                  {["RED", "ORANGE", "YELLOW", "GREEN", "BLUE", "PURPLE"].map((f) => (
                    <option key={f} value={f}>
                      {f[0] + f.slice(1).toLowerCase()}
                    </option>
                  ))}
                </select>
              </ActionRow>
            </section>

            <section className="rounded-xl border border-line">
              <div className="flex items-center gap-2 border-b border-line px-4 py-2.5 text-[13px]">
                <span className="font-semibold">Matches in the last 12 months:</span>
                {preview ? (
                  <span>
                    {preview.matched} transaction{preview.matched === 1 ? "" : "s"}
                    {preview.matched > 0 && <span className="text-ink-3"> ({preview.changes} would change)</span>}
                  </span>
                ) : (
                  <span className="text-ink-3">—</span>
                )}
              </div>
              {preview && preview.sample.length > 0 && (
                <div className="max-h-56 overflow-y-auto">
                  <table className="w-full table-fixed text-[12px]">
                    <tbody>
                      {preview.sample.map((t) => (
                        <tr key={t.id} className={cn("h-8 border-b border-line/60", !t.changes && "text-ink-3")}>
                          <td className="w-20 pl-4 tabular-nums">{t.date.slice(5).replace("-", "/")}</td>
                          <td className="truncate pr-2">{t.payeeName}</td>
                          <td className="truncate pr-2 text-ink-3">{t.accountName}</td>
                          <td className="truncate pr-2">{t.categoryName ?? <i>no category</i>}</td>
                          <td className="w-24 pr-4 text-right tabular-nums">{money(t.amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
          <div className="flex items-center gap-3 border-t border-line px-6 py-3">
            <label className="flex items-center gap-2 text-[13px]">
              <input type="checkbox" checked={applyExisting} onChange={(e) => setApplyExisting(e.target.checked)} />
              Also apply to {preview?.changes ?? 0} existing transaction{preview?.changes === 1 ? "" : "s"}
            </label>
            <label className="flex items-center gap-2 text-[13px]">
              <input type="checkbox" checked={draft.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
              Enabled
            </label>
            <button onClick={() => onOpenChange(false)} className="ml-auto h-9 rounded-lg px-3 text-[13px] font-semibold text-ink-2 hover:bg-surface-3">
              Cancel
            </button>
            <button
              onClick={save}
              disabled={busy}
              className="h-9 rounded-lg bg-brand px-4 text-[13px] font-bold text-brand-ink hover:brightness-110 disabled:opacity-50"
            >
              Save rule
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ActionRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-32 text-[13px] text-ink-2">{label}</span>
      {children}
    </div>
  );
}

function AmountInput({ cents, onChange }: { cents: number; onChange: (c: number) => void }) {
  const [text, setText] = useState(cents ? centsToInput(cents) : "");
  return (
    <MoneyInput
      className={cn(inputCls, "w-28 text-right tabular-nums")}
      inputMode="decimal"
      value={text}
      placeholder="0.00"
      onChange={(e) => {
        setText(e.target.value);
        const v = parseMoney(e.target.value);
        if (v !== null) onChange(Math.abs(v));
      }}
    />
  );
}

function ConditionValue({
  c,
  onChange,
  payees,
  accounts,
}: {
  c: RuleCondition;
  onChange: (c: RuleCondition) => void;
  payees: Array<{ id: string; name: string }>;
  accounts: Account[];
}) {
  switch (c.field) {
    case "payee":
      if (c.op === "contains") return <input className={cn(inputCls, "w-64")} value={c.value} placeholder="text" onChange={(e) => onChange({ ...c, value: e.target.value })} />;
      return (
        <select className={cn(inputCls, "w-64")} value={c.value} onChange={(e) => onChange({ ...c, value: e.target.value })}>
          {payees.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      );
    case "account":
      return (
        <select className={cn(inputCls, "w-64")} value={c.value} onChange={(e) => onChange({ ...c, value: e.target.value })}>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      );
    case "amount":
      return (
        <>
          <AmountInput cents={c.value} onChange={(value) => onChange({ ...c, value })} />
          {c.op === "between" && (
            <>
              <span className="text-[13px] text-ink-3">and</span>
              <AmountInput cents={c.value2} onChange={(value2) => onChange({ ...c, value2 })} />
            </>
          )}
        </>
      );
    case "direction":
      return (
        <select className={cn(inputCls, "w-32")} value={c.value} onChange={(e) => onChange({ ...c, value: e.target.value as "outflow" | "inflow" })}>
          <option value="outflow">outflow</option>
          <option value="inflow">inflow</option>
        </select>
      );
    default:
      return <input className={cn(inputCls, "w-64")} value={c.value} placeholder="text" onChange={(e) => onChange({ ...c, value: e.target.value } as RuleCondition)} />;
  }
}
