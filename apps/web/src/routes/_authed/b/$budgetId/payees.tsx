import { createFileRoute, getRouteApi, Link, useRouter } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Merge, Plus, Search, Trash2, X } from "lucide-react";
import z from "zod";
import type { PayeeRenameOp } from "@pine/budget";
import {
  addRenameRuleAction,
  combinePayeesAction,
  deletePayeeAliasAction,
  deletePayeesAction,
  deleteRenameRuleAction,
  getPayeeAction,
  getRegisterOptionsAction,
  listPayeesAction,
  previewRenameRuleAction,
  updatePayeeAction,
} from "@/entities/budget/actions";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { todayISO } from "@/lib/money";
import { cn } from "@/lib/utils";

const budgetRoute = getRouteApi("/_authed/b/$budgetId");

export const Route = createFileRoute("/_authed/b/$budgetId/payees")({
  validateSearch: z.object({ p: z.string().uuid().optional() }),
  loaderDeps: ({ search }) => ({ p: search.p }),
  loader: async ({ params, deps }) => {
    const [payees, options, payee] = await Promise.all([
      listPayeesAction({ data: { budgetId: params.budgetId } }),
      getRegisterOptionsAction({ data: { budgetId: params.budgetId } }),
      deps.p ? getPayeeAction({ data: { id: deps.p, today: todayISO() } }).catch(() => null) : null,
    ]);
    return { payees, options, payee };
  },
  component: PayeesPage,
});

type ListPayee = Awaited<ReturnType<typeof listPayeesAction>>[number];
type Detail = NonNullable<Awaited<ReturnType<typeof getPayeeAction>>>;
type Options = Awaited<ReturnType<typeof getRegisterOptionsAction>>;

const OPS: Array<{ op: PayeeRenameOp; label: string }> = [
  { op: "contains", label: "Contains" },
  { op: "startsWith", label: "Starts with" },
  { op: "endsWith", label: "Ends with" },
  { op: "is", label: "Is" },
];
const OP_LABEL = Object.fromEntries(OPS.map((o) => [o.op, o.label.toLowerCase()]));

const inputCls =
  "h-9 rounded-lg border border-line bg-surface px-3 text-[14px] outline-none focus:border-brand focus:ring-[3px] focus:ring-brand/20 disabled:opacity-60";

async function attempt<T>(fn: () => Promise<T>, ok?: string): Promise<{ ok: true; value: T } | { ok: false }> {
  try {
    const value = await fn();
    if (ok) toast.success(ok);
    return { ok: true, value };
  } catch (err) {
    toast.error(err instanceof Error ? err.message : "Failed");
    return { ok: false };
  }
}

function PayeesPage() {
  const { payees, options, payee } = Route.useLoaderData();
  const { budgetId } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const { budget } = budgetRoute.useLoaderData();
  const canEdit = budget?.isMine ?? false;
  const router = useRouter();
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [combining, setCombining] = useState(false);

  const visible = useMemo(() => {
    const words = filter.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return words.length ? payees.filter((p) => words.every((w) => p.name.toLowerCase().includes(w))) : payees;
  }, [payees, filter]);

  // Drop selections that no longer exist (after combine/delete).
  useEffect(() => {
    const ids = new Set(payees.map((p) => p.id));
    setSelected((s) => (([...s].every((id) => ids.has(id)) ? s : new Set([...s].filter((id) => ids.has(id))))));
  }, [payees]);

  // Keep the open payee visible in the list (deep links, after combining).
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (search.p) listRef.current?.querySelector(`[data-id="${search.p}"]`)?.scrollIntoView({ block: "nearest" });
  }, [search.p]);

  const open = (id: string | undefined) => navigate({ search: { p: id }, replace: true });
  const reload = () => router.invalidate();
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const selectedPayees = payees.filter((p) => selected.has(p.id));
  const allVisibleSelected = visible.length > 0 && visible.every((p) => selected.has(p.id));

  return (
    <div className="flex h-full min-h-0 flex-col p-3 md:p-4 md:pl-0">
      <header className="flex items-center gap-3 px-2 pb-5 pt-3">
        <div>
          <h1 className="page-title">Payees</h1>
          <p className="page-subtitle mt-1">
            {payees.length} payees. Rename, set how they're categorized, and combine duplicates. Renaming rules turn bank descriptions into
            the payee you want on every import.
          </p>
        </div>
      </header>
      <div className="flex min-h-0 flex-1 gap-4">
        <aside className="card flex w-[22rem] shrink-0 flex-col overflow-hidden">
          <div className="flex items-center gap-2 border-b border-line p-3">
            {canEdit && (
              <input
                type="checkbox"
                aria-label="Select all shown"
                checked={allVisibleSelected}
                onChange={() =>
                  setSelected((s) => {
                    const n = new Set(s);
                    for (const p of visible) allVisibleSelected ? n.delete(p.id) : n.add(p.id);
                    return n;
                  })
                }
                className="size-4 accent-[var(--color-brand)]"
              />
            )}
            <label className="flex h-9 flex-1 items-center gap-2 rounded-full bg-surface px-3.5 ring-1 ring-line focus-within:ring-brand">
              <Search className="size-4 text-ink-3" />
              <input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Search payees"
                className="w-full bg-transparent text-[13px] outline-none placeholder:text-ink-3"
              />
              {filter && (
                <button onClick={() => setFilter("")} aria-label="Clear search" className="text-ink-3 hover:text-ink">
                  <X className="size-3.5" />
                </button>
              )}
            </label>
          </div>
          {selected.size > 0 && (
            <div className="flex items-center gap-2 border-b border-line bg-brand-soft/50 px-3 py-2 text-[13px]">
              <span className="font-semibold">{selected.size} selected</span>
              <button onClick={() => setSelected(new Set())} className="text-ink-3 hover:text-ink">
                Clear
              </button>
              <div className="ml-auto" />
              <button
                disabled={selected.size < 2}
                onClick={() => setCombining(true)}
                className="flex h-7 items-center gap-1 rounded-md bg-brand px-2.5 text-[12px] font-bold text-brand-ink hover:brightness-110 disabled:opacity-40"
              >
                <Merge className="size-3.5" /> Combine
              </button>
              <button
                disabled={selectedPayees.some((p) => p.transactions > 0)}
                title={selectedPayees.some((p) => p.transactions > 0) ? "Only payees without transactions can be deleted" : undefined}
                onClick={async () => {
                  const res = await attempt(
                    () => deletePayeesAction({ data: { budgetId, ids: [...selected] } }),
                    `Deleted ${selected.size} payee${selected.size === 1 ? "" : "s"}`,
                  );
                  if (res.ok) {
                    if (search.p && selected.has(search.p)) open(undefined);
                    setSelected(new Set());
                    await reload();
                  }
                }}
                className="flex h-7 items-center gap-1 rounded-md px-2 text-[12px] font-semibold text-neg hover:bg-neg-soft disabled:opacity-40"
              >
                <Trash2 className="size-3.5" />
              </button>
            </div>
          )}
          <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto">
            {visible.length === 0 && <div className="p-6 text-center text-[13px] text-ink-3">No payees match</div>}
            {visible.map((p) => (
              <div
                key={p.id}
                data-id={p.id}
                className={cn(
                  "group flex cursor-pointer items-center gap-2.5 border-b border-line/60 px-3 py-2 text-[13px] hover:bg-surface-2",
                  search.p === p.id && "bg-brand-soft text-brand-soft-ink hover:bg-brand-soft",
                )}
                onClick={() => open(p.id)}
              >
                {canEdit && (
                  <input
                    type="checkbox"
                    checked={selected.has(p.id)}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => toggle(p.id)}
                    aria-label={`Select ${p.name}`}
                    className="size-4 shrink-0 accent-[var(--color-brand)]"
                  />
                )}
                <span className="min-w-0 flex-1 truncate" title={p.name}>
                  {p.name}
                </span>
                {p.renameRules > 0 && (
                  <span title="Has renaming rules" className="rounded bg-surface-3 px-1 text-[10px] font-semibold text-ink-3">
                    {p.renameRules} rule{p.renameRules === 1 ? "" : "s"}
                  </span>
                )}
                <span className="w-8 shrink-0 text-right text-[11px] tabular-nums text-ink-3">{p.transactions || ""}</span>
              </div>
            ))}
          </div>
        </aside>
        <main className="min-h-0 flex-1 overflow-y-auto">
          {payee ? (
            <PayeeDetail key={payee.id} budgetId={budgetId} payee={payee} options={options} canEdit={canEdit} onChanged={reload} onGone={() => open(undefined)} />
          ) : (
            <div className="py-24 text-center text-[14px] text-ink-3">Select a payee to edit it, or select several to combine them.</div>
          )}
        </main>
      </div>
      {combining && (
        <CombineDialog
          budgetId={budgetId}
          payees={selectedPayees}
          onClose={() => setCombining(false)}
          onDone={async (targetId) => {
            setCombining(false);
            setSelected(new Set());
            await navigate({ search: { p: targetId }, replace: true });
            await reload();
          }}
        />
      )}
    </div>
  );
}

function Card({ title, children, right }: { title: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <section className="card">
      <div className="flex items-center gap-2 border-b border-line px-5 py-3.5">
        <h2 className="text-[15px] font-bold">{title}</h2>
        {right && <div className="ml-auto">{right}</div>}
      </div>
      <div className="space-y-3 px-5 py-4">{children}</div>
    </section>
  );
}

function PayeeDetail({
  budgetId,
  payee,
  options,
  canEdit,
  onChanged,
  onGone,
}: {
  budgetId: string;
  payee: Detail;
  options: Options;
  canEdit: boolean;
  onChanged: () => Promise<void>;
  onGone: () => void;
}) {
  const [name, setName] = useState(payee.name);
  useEffect(() => setName(payee.name), [payee.name]);

  const saveName = async () => {
    const next = name.trim();
    if (!next || next === payee.name) return setName(payee.name);
    const res = await attempt(() => updatePayeeAction({ data: { id: payee.id, name: next } }));
    if (!res.ok) setName(payee.name);
    await onChanged();
  };

  const setMode = async (categoryMode: Detail["categoryMode"], defaultCategoryId?: string | null) => {
    if (categoryMode === "FIXED" && !(defaultCategoryId ?? payee.defaultCategoryId)) {
      // Pick something sensible: what history suggests, else the first category.
      defaultCategoryId = payee.history.categoryId ?? options.categoryGroups[0]?.categories[0]?.id ?? null;
    }
    await attempt(() => updatePayeeAction({ data: { id: payee.id, categoryMode, defaultCategoryId } }));
    await onChanged();
  };

  const radio = "mt-0.5 size-4 shrink-0 accent-[var(--color-brand)]";

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-6">
      <Card title="Payee Name">
        <input
          className={cn(inputCls, "w-full")}
          value={name}
          disabled={!canEdit}
          onChange={(e) => setName(e.target.value)}
          onBlur={saveName}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") {
              setName(payee.name);
              setTimeout(() => (document.activeElement as HTMLElement | null)?.blur());
            }
          }}
        />
        <div className="flex items-center text-[13px] text-ink-3">
          {payee.transactions === 0 ? (
            "No transactions"
          ) : (
            <Link to="/b/$budgetId/accounts" params={{ budgetId }} search={{ q: payee.name }} className="font-semibold text-brand hover:underline">
              {payee.transactions} transaction{payee.transactions === 1 ? "" : "s"}
            </Link>
          )}
          {canEdit && payee.transactions === 0 && (
            <button
              onClick={async () => {
                const res = await attempt(() => deletePayeesAction({ data: { budgetId, ids: [payee.id] } }), "Payee deleted");
                if (res.ok) {
                  onGone();
                  await onChanged();
                }
              }}
              className="ml-auto flex items-center gap-1 rounded-md px-2 py-1 text-[12px] font-semibold text-neg hover:bg-neg-soft"
            >
              <Trash2 className="size-3.5" /> Delete payee
            </button>
          )}
        </div>
      </Card>

      <Card title="Categorization">
        <label className="flex gap-3 text-[14px]">
          <input type="radio" className={radio} disabled={!canEdit} checked={payee.categoryMode === "HISTORY"} onChange={() => setMode("HISTORY")} />
          <div>
            <div>Auto-categorize based on payee history</div>
            {payee.categoryMode === "HISTORY" && (
              <div className="mt-1.5 space-y-1.5 text-[13px] text-ink-2">
                <p>
                  New {payee.name} transactions get the category you've used most for this payee recently (weighted toward recent ones and
                  similar amounts). This updates as you categorize.
                </p>
                <p>
                  Current default category:{" "}
                  <b className="text-ink">{payee.history.categoryName ?? "Not yet set"}</b>
                  {payee.history.categoryName && !payee.history.confident && (
                    <span className="text-ink-3"> (history is mixed, so it's only offered as a suggestion)</span>
                  )}
                </p>
              </div>
            )}
          </div>
        </label>
        <label className="flex gap-3 text-[14px]">
          <input type="radio" className={radio} disabled={!canEdit} checked={payee.categoryMode === "FIXED"} onChange={() => setMode("FIXED")} />
          <div className="flex-1">
            <div>Always use my choice</div>
            {payee.categoryMode === "FIXED" && (
              <select
                className={cn(inputCls, "mt-2 w-80")}
                disabled={!canEdit}
                value={payee.defaultCategoryId ?? ""}
                onChange={(e) => setMode("FIXED", e.target.value)}
              >
                {options.categoryGroups.map((g) => (
                  <optgroup key={g.id} label={g.name}>
                    {g.categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            )}
          </div>
        </label>
        <label className="flex gap-3 text-[14px]">
          <input type="radio" className={radio} disabled={!canEdit} checked={payee.categoryMode === "NONE"} onChange={() => setMode("NONE")} />
          <div>Do not auto-categorize {payee.name}</div>
        </label>
        <p className="text-[12px] text-ink-3">Rules on the Rules page still take precedence over these settings.</p>
      </Card>

      <RenamingCard payee={payee} canEdit={canEdit} onChanged={onChanged} />

      {payee.aliases.length > 0 && (
        <Card title="Learned matches">
          <p className="text-[13px] text-ink-3">
            Bank descriptions Pine learned from your approvals and edits. Imports whose cleaned-up description equals one of these become{" "}
            {payee.name}.
          </p>
          <div className="flex flex-wrap gap-1.5">
            {payee.aliases.map((a) => (
              <span key={a.id} className="inline-flex items-center gap-1 rounded-md bg-surface-2 px-2 py-1 text-[12px] ring-1 ring-line">
                {a.pattern}
                {canEdit && (
                  <button
                    aria-label={`Forget ${a.pattern}`}
                    className="text-ink-3 hover:text-neg"
                    onClick={async () => {
                      await attempt(() => deletePayeeAliasAction({ data: { id: a.id } }));
                      await onChanged();
                    }}
                  >
                    <X className="size-3" />
                  </button>
                )}
              </span>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}

function useRenamePreview(payeeId: string | null, op: PayeeRenameOp, value: string) {
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof previewRenameRuleAction>> | null>(null);
  useEffect(() => {
    if (!payeeId || !value.trim()) return setPreview(null);
    let live = true;
    const t = setTimeout(() => {
      previewRenameRuleAction({ data: { payeeId, op, value } })
        .then((p) => live && setPreview(p))
        .catch(() => live && setPreview(null));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [payeeId, op, value]);
  return preview;
}

function RenamingCard({ payee, canEdit, onChanged }: { payee: Detail; canEdit: boolean; onChanged: () => Promise<void> }) {
  const [op, setOp] = useState<PayeeRenameOp>("contains");
  const [value, setValue] = useState("");
  const [applyExisting, setApplyExisting] = useState(true);
  const [busy, setBusy] = useState(false);
  const preview = useRenamePreview(canEdit ? payee.id : null, op, value);
  const input = useRef<HTMLInputElement>(null);
  const affected = (preview?.payees.length ?? 0) + (preview?.transactions ?? 0);

  const add = async () => {
    if (!value.trim() || busy) return;
    setBusy(true);
    const out = await attempt(() => addRenameRuleAction({ data: { payeeId: payee.id, op, value, applyExisting: applyExisting && affected > 0 } }));
    setBusy(false);
    if (!out.ok) return;
    const res = out.value;
    const parts = [
      res.combined && `combined ${res.combined} payee${res.combined === 1 ? "" : "s"}`,
      res.moved && `moved ${res.moved} transaction${res.moved === 1 ? "" : "s"}`,
    ].filter(Boolean);
    toast.success(parts.length ? `Rule added; ${parts.join(", ")}` : "Rule added");
    setValue("");
    input.current?.focus();
    await onChanged();
  };

  return (
    <Card title="Renaming">
      <p className="text-[13px] text-ink-2">
        Imported transactions whose bank description matches one of these become <b>{payee.name}</b>. They're checked before learned
        matches and Rules, and the most specific match wins (so “venmo *alex” beats “venmo”).
      </p>
      {payee.renameRules.length > 0 && (
        <ul className="divide-y divide-line rounded-lg ring-1 ring-line">
          {payee.renameRules.map((r) => (
            <li key={r.id} className="flex items-center gap-2 px-3 py-2 text-[13px]">
              <span className="text-ink-3">Bank description {OP_LABEL[r.op]}</span>
              <span className="font-semibold">“{r.value}”</span>
              {canEdit && (
                <button
                  aria-label="Remove rule"
                  className="ml-auto rounded-md p-1 text-ink-3 hover:bg-neg-soft hover:text-neg"
                  onClick={async () => {
                    await attempt(() => deleteRenameRuleAction({ data: { id: r.id } }));
                    await onChanged();
                  }}
                >
                  <Trash2 className="size-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <>
          <div className="flex items-center gap-2">
            <select className={cn(inputCls, "w-36")} value={op} onChange={(e) => setOp(e.target.value as PayeeRenameOp)}>
              {OPS.map((o) => (
                <option key={o.op} value={o.op}>
                  {o.label}
                </option>
              ))}
            </select>
            <input
              ref={input}
              className={cn(inputCls, "flex-1")}
              value={value}
              placeholder="e.g. ACME12345 or VENMO *Alex"
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && add()}
            />
            <button
              onClick={add}
              disabled={!value.trim() || busy}
              aria-label="Add renaming rule"
              className="flex size-9 items-center justify-center rounded-lg text-brand ring-1 ring-line hover:bg-brand-soft disabled:opacity-40"
            >
              <Plus className="size-4" strokeWidth={2.5} />
            </button>
          </div>
          {preview && value.trim() && (
            <div className="rounded-lg bg-surface-2 px-3 py-2.5 text-[13px]">
              {affected === 0 ? (
                <span className="text-ink-3">Nothing existing matches. The rule will apply to future imports.</span>
              ) : (
                <>
                  <label className="flex items-center gap-2 font-semibold">
                    <input type="checkbox" checked={applyExisting} onChange={(e) => setApplyExisting(e.target.checked)} className="accent-[var(--color-brand)]" />
                    Also fix what's already here:
                  </label>
                  <ul className="mt-1.5 space-y-0.5 pl-6 text-ink-2">
                    {preview.payees.length > 0 && (
                      <li>
                        Combine {preview.payees.length} payee{preview.payees.length === 1 ? "" : "s"} into {payee.name}:
                        <ul className="mt-0.5 max-h-40 overflow-y-auto pl-3 text-[12px] text-ink-3">
                          {preview.payees.slice(0, 50).map((p) => (
                            <li key={p.id} className="truncate">
                              {p.name} <span className="tabular-nums">({p.transactions})</span>
                            </li>
                          ))}
                          {preview.payees.length > 50 && <li>…and {preview.payees.length - 50} more</li>}
                        </ul>
                      </li>
                    )}
                    {preview.transactions > 0 && (
                      <li>
                        Move {preview.transactions} other transaction{preview.transactions === 1 ? "" : "s"} whose bank description matches
                      </li>
                    )}
                  </ul>
                </>
              )}
            </div>
          )}
        </>
      )}
    </Card>
  );
}

const NOISE = new Set(["vis", "visa", "pos", "debit", "credit", "card", "purchase", "ach", "ppd", "web", "direct", "recurring", "payment"]);

/** "VENMO *Alex Smith VIS 0423…" and "VENMO *Alex Smith VIS 0610…" → "VENMO *Alex Smith". */
function commonPrefix(names: string[]) {
  if (names.length < 2) return "";
  let p = names[0]!;
  for (const n of names.slice(1)) {
    let i = 0;
    while (i < p.length && i < n.length && p[i]!.toLowerCase() === n[i]!.toLowerCase()) i++;
    p = p.slice(0, i);
  }
  // Cut back to whole words, and drop trailing words with digits (store numbers, dates).
  const whole = names.every((n) => n.length === p.length || /\s/.test(n[p.length]!)) ? p : p.replace(/\S*$/, "");
  const words = whole.trim().split(/\s+/).filter(Boolean);
  // Drop trailing reference numbers and bank noise ("VIS 0423", "DEBIT CARD PURCHASE").
  while (words.length && (/\d/.test(words.at(-1)!) || NOISE.has(words.at(-1)!.toLowerCase()))) words.pop();
  const out = words.join(" ");
  return out.length >= 3 ? out : "";
}

function CombineDialog({
  budgetId,
  payees,
  onClose,
  onDone,
}: {
  budgetId: string;
  payees: ListPayee[];
  onClose: () => void;
  onDone: (targetId: string) => Promise<void>;
}) {
  const byUse = [...payees].sort((a, b) => b.transactions - a.transactions);
  // Suggest a rule from the raw bank-style names ("VENMO *Alex Smith VIS 0423 …"), not clean ones.
  const raw = payees.map((p) => p.name).filter((n) => /\d|\*/.test(n));
  const prefix = commonPrefix(raw.length >= 2 ? raw : payees.map((p) => p.name));
  const [targetId, setTargetId] = useState(byUse[0]!.id);
  const [name, setName] = useState(() => {
    // The common part is usually a better name than any one bank string.
    const shortest = [...payees].sort((a, b) => a.name.length - b.name.length)[0]!.name;
    // A clean, existing name wins; otherwise the shared part minus processor prefixes ("VENMO *").
    if (byUse[0]!.name.length <= 40 && !/\d/.test(byUse[0]!.name) && !/\*/.test(byUse[0]!.name)) return byUse[0]!.name;
    return prefix && prefix.length < shortest.length ? prefix.replace(/^[^*]*\*\s*/, "") : byUse[0]!.name;
  });
  const [ruleOn, setRuleOn] = useState(!!prefix);
  const [ruleValue, setRuleValue] = useState(prefix);
  const [busy, setBusy] = useState(false);
  const total = payees.reduce((s, p) => s + p.transactions, 0);

  const submit = async () => {
    setBusy(true);
    const res = await attempt(
      () =>
        combinePayeesAction({
          data: {
            budgetId,
            ids: payees.map((p) => p.id),
            targetId,
            name: name.trim() || undefined,
            renameRule: ruleOn && ruleValue.trim() ? { op: "contains", value: ruleValue.trim() } : undefined,
          },
        }),
      `Combined ${payees.length} payees`,
    );
    setBusy(false);
    if (res.ok) await onDone(targetId);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg overflow-hidden">
        <DialogHeader>
          <DialogTitle>Combine {payees.length} payees</DialogTitle>
        </DialogHeader>
        <div className="min-w-0 space-y-4 text-[13px]">
          <p className="text-ink-2">
            All {total} transaction{total === 1 ? "" : "s"} move to one payee. The others are removed, and their names are remembered so future
            imports land on the combined payee.
          </p>
          <div>
            <div className="mb-1.5 font-semibold">Keep the settings of</div>
            <div className="max-h-48 space-y-1 overflow-y-auto rounded-lg p-1 ring-1 ring-line">
              {byUse.map((p) => (
                <label key={p.id} className="flex min-w-0 items-center gap-2 rounded-md px-2 py-1 hover:bg-surface-2">
                  <input type="radio" checked={targetId === p.id} onChange={() => setTargetId(p.id)} className="accent-[var(--color-brand)]" />
                  <span className="min-w-0 flex-1 truncate" title={p.name}>{p.name}</span>
                  <span className="tabular-nums text-ink-3">{p.transactions}</span>
                </label>
              ))}
            </div>
          </div>
          <label className="block">
            <div className="mb-1.5 font-semibold">Name</div>
            <input className={cn(inputCls, "w-full")} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <div>
            <label className="flex items-center gap-2 font-semibold">
              <input type="checkbox" checked={ruleOn} onChange={(e) => setRuleOn(e.target.checked)} className="accent-[var(--color-brand)]" />
              Also rename future imports whose description contains
            </label>
            <input
              className={cn(inputCls, "mt-1.5 w-full")}
              value={ruleValue}
              disabled={!ruleOn}
              onChange={(e) => setRuleValue(e.target.value)}
              placeholder="e.g. VENMO *Alex"
            />
          </div>
        </div>
        <div className="mt-2 flex justify-end gap-2">
          <button onClick={onClose} className="h-9 rounded-lg px-3 text-[13px] font-semibold text-ink-2 hover:bg-surface-3">
            Cancel
          </button>
          <button
            onClick={submit}
            disabled={busy || !name.trim()}
            className="h-9 rounded-lg bg-brand px-4 text-[13px] font-bold text-brand-ink hover:brightness-110 disabled:opacity-50"
          >
            Combine
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
