import { Link, useRouter } from "@tanstack/react-router";
import { Fragment, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { toast } from "sonner";
import {
  ArrowLeftRight,
  Check,
  CheckCheck,
  ChevronDown,
  Circle,
  CircleCheck,
  Flag,
  ListFilter,
  Lock,
  MoreHorizontal,
  Plus,
  Search,
  Sparkles,
  Split,
  SquareCheck,
  StickyNote,
  Trash2,
  X,
} from "lucide-react";
import { FloatingBar, FloatingDivider, floatingBtn } from "./floating-bar";
import {
  approveTransactionsAction,
  bulkUpdateTransactionsAction,
  suggestCategoryAction,
  unlockTransactionAction,
  createTransactionAction,
  deleteTransactionAction,
  setClearedAction,
  updateTransactionAction,
} from "@/entities/budget/actions";
import type {
  getRegisterOptionsAction,
  listAccountsAction,
  listTransactionsAction,
} from "@/entities/budget/actions";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { RegisterCombobox, type RegisterOption } from "./register-combobox";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { HistoryControls } from "@/components/budget/history-controls";
import { Sheet, SheetClose, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { useMediaQuery } from "@/hooks/use-media-query";
import { centsToInput, money as formatMoney, parseMoney, todayISO } from "@/lib/money";
import { MoneyInput, MoneyText, useMoney } from "@/components/budget/demo-mode";
import { keepValueOnOperator } from "@/lib/money-input";
import { cn } from "@/lib/utils";

type Page = Awaited<ReturnType<typeof listTransactionsAction>>;
type Txn = Page["rows"][number];
type Account = Awaited<ReturnType<typeof listAccountsAction>>[number];
type Options = Awaited<ReturnType<typeof getRegisterOptionsAction>>;
type FlagColor = NonNullable<Txn["flagColor"]>;

type Draft = {
  id?: string;
  accountId: string;
  date: string;
  payee: string; // payee name, or "Transfer : Account" for transfers
  categoryId: string; // "" = none, "split" = split
  memo: string;
  outflow: string;
  inflow: string;
  flagColor: FlagColor | null;
  splits: Array<{ categoryId: string; memo: string; outflow: string; inflow: string }>;
  /** Read-only: the bank's description of an imported transaction. */
  bankText?: string | null;
};

// Match the editor's 8px cell gutter and 8px + 1px input inset on both text edges.
const editableCellInset = "pl-[9px] pr-[17px]";

type EditField = "account" | "date" | "payee" | "category" | "memo" | "outflow" | "inflow";

function focusInput(row: HTMLElement | null, field: EditField) {
  const input = row?.querySelector<HTMLInputElement>(`input[data-field="${field}"]:not(:disabled)`);
  input?.focus();
  return !!input;
}

const TRANSFER_PREFIX = "Transfer : ";

export const FLAGS: Array<{ color: FlagColor; label: string; className: string }> = [
  { color: "RED", label: "Red", className: "text-[#ef4444]" },
  { color: "ORANGE", label: "Orange", className: "text-[#f97316]" },
  { color: "YELLOW", label: "Yellow", className: "text-[#eab308]" },
  { color: "GREEN", label: "Green", className: "text-[#22c55e]" },
  { color: "BLUE", label: "Blue", className: "text-[#3b82f6]" },
  { color: "PURPLE", label: "Purple", className: "text-[#a855f7]" },
];
const flagClass = (c: FlagColor | null) => FLAGS.find((f) => f.color === c)?.className;

/**
 * The description the bank sent, when it says more than the payee name. "PayPal" alone doesn't
 * tell you who was paid; "THERESALFRIESS INST XFER PAYPAL ACH WEB" does.
 */
function bankText(t: { payeeName: string | null; importedPayee: string | null }): string | null {
  const raw = t.importedPayee?.trim();
  if (!raw) return null;
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, "");
  return norm(raw) === norm(t.payeeName ?? "") ? null : raw;
}

const formatDate = (iso: string) => {
  const [y, m, d] = iso.split("-");
  return `${m}/${d}/${y!.slice(2)}`;
};

type Op = {
  key: number;
  /** Rows to hide (deleted, or replaced by an edit). */
  hide?: string[];
  /** Rows to show that the server hasn't returned yet. */
  add?: Txn[];
  /** Field changes by row id. */
  patch?: Record<string, Partial<Txn>>;
  /** The request succeeded; drop the op once server rows reflect it. */
  done?: boolean;
  /** Row ids that existed when an `add` op started (to spot the newly created rows). */
  baseIds?: Set<string>;
};

const PATCH_FIELDS = ["categoryId", "memo", "flagColor", "cleared", "approved"] as const;

/** Do the server rows already show this op's change? */
function reflected(op: Op, rows: Txn[]): boolean {
  const byId = new Map(rows.map((t) => [t.id, t]));
  if (op.hide?.some((id) => byId.has(id))) return false;
  if (op.patch) {
    for (const [id, p] of Object.entries(op.patch)) {
      const row = byId.get(id);
      if (!row) continue; // gone: nothing left to override
      for (const f of PATCH_FIELDS) if (f in p && row[f] !== p[f]) return false;
    }
  }
  if (op.add) {
    const fresh = rows.filter((t) => !op.baseIds?.has(t.id));
    for (const a of op.add) {
      const found = fresh.some((t) => t.accountId === a.accountId && t.date === a.date && t.amount === a.amount);
      if (!found) return false;
    }
  }
  return true;
}
let opSeq = 0;
const isTemp = (t: Txn) => t.id.startsWith("temp-");

/** Server rows + pending ops, in register order (date desc, newest first within a day). */
function applyOps(rows: Txn[], ops: Op[], accountId?: string): Txn[] {
  if (ops.length === 0) return rows;
  const hidden = new Set(ops.flatMap((o) => o.hide ?? []));
  let out = rows.filter((t) => !hidden.has(t.id));
  for (const o of ops) {
    if (o.patch) out = out.map((t) => (o.patch![t.id] ? { ...t, ...o.patch![t.id] } : t));
  }
  const added = ops.flatMap((o) => o.add ?? []).filter((t) => !accountId || t.accountId === accountId);
  for (const t of added) {
    const i = out.findIndex((x) => x.date <= t.date);
    out = i < 0 ? [...out, t] : [...out.slice(0, i), t, ...out.slice(i)];
  }
  return out;
}

export function Register({
  budgetId,
  accountId,
  accounts,
  page,
  options,
  canEdit,
  query: serverQuery,
  onQueryChange,
  onLoadMore,
  filters,
  onFiltersChange,
  unapprovedCount = 0,
  toolbarActions,
}: {
  budgetId: string;
  accountId?: string;
  accounts: Account[];
  page: Page;
  options: Options;
  canEdit: boolean;
  /** Search term applied on the server (lives in the URL). */
  query: string;
  onQueryChange: (q: string) => void;
  onLoadMore: () => void;
  /** Server-side register filters (live in the URL). */
  filters?: { unapproved: boolean; hideReconciled: boolean };
  onFiltersChange?: (f: { unapproved: boolean; hideReconciled: boolean }) => void;
  /** Unapproved transactions in this register (all of them, not just loaded ones). */
  unapprovedCount?: number;
  /** Secondary buttons next to "Add transaction" (e.g. File import). */
  toolbarActions?: Array<{ label: string; icon?: React.ReactNode; onClick: () => void }>;
}) {
  const money = useMoney();
  const transactions = page.rows;
  const router = useRouter();
  // Once the last unapproved row is approved, the "Only unapproved" view has nothing left to show:
  // go back to all transactions.
  const reviewDone = !!filters?.unapproved && unapprovedCount === 0;
  useEffect(() => {
    if (reviewDone && filters && onFiltersChange) onFiltersChange({ ...filters, unapproved: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reviewDone]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [editField, setEditField] = useState<EditField>();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // Typed text; pushed to the URL (server search) after a short pause.
  const [query, setQuery] = useState(serverQuery);
  const [lastServerQuery, setLastServerQuery] = useState(serverQuery);
  if (lastServerQuery !== serverQuery) {
    setLastServerQuery(serverQuery);
    setQuery(serverQuery);
  }
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typeQuery = (q: string) => {
    setQuery(q);
    if (debounce.current) clearTimeout(debounce.current);
    debounce.current = setTimeout(() => onQueryChange(q.trim()), 250);
  };
  const showAccount = !accountId;
  // Tracking accounts (mortgage, investments) never use categories.
  const showCategory = !accountId || accounts.find((a) => a.id === accountId)?.onBudget !== false;
  const accountById = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const isTracking = (id: string) => accountById.get(id)?.onBudget === false;

  // Optimistic edits layered over server data. Each op is removed once its request finishes
  // and the router has reloaded (so the server data already contains the change).
  const [ops, setOps] = useState<Op[]>([]);
  const view = useMemo(() => applyOps(transactions, ops, accountId), [transactions, ops, accountId]);
  // A pending op is dropped only when the server rows on screen already show its change, so the
  // old value can never reappear (even if an older reload lands after the save finished).
  const [lastRows, setLastRows] = useState(transactions);
  if (lastRows !== transactions) {
    setLastRows(transactions);
    const keep = ops.filter((o) => !(o.done && reflected(o, transactions)));
    if (keep.length !== ops.length) setOps(keep);
  }

  const optimistic = async (op: Omit<Op, "key" | "done" | "baseIds">, request: () => Promise<unknown>, onError?: () => void) => {
    const key = ++opSeq;
    const baseIds = op.add ? new Set(transactions.map((t) => t.id)) : undefined;
    setOps((o) => [...o, { ...op, key, baseIds }]);
    try {
      await request();
    } catch (err) {
      setOps((o) => o.filter((x) => x.key !== key));
      onError?.();
      toast.error(err instanceof Error ? err.message : "Failed to save");
      return;
    }
    setOps((o) => o.map((x) => (x.key === key ? { ...x, done: true } : x)));
    await router.invalidate();
    // Safety net: if the reloaded rows somehow never match, stop overriding after a while.
    setTimeout(() => setOps((o) => o.filter((x) => x.key !== key)), 8000);
  };
  const categoryName = useMemo(() => {
    const m = new Map<string, string>();
    for (const g of options.categoryGroups) for (const c of g.categories) m.set(c.id, c.name);
    return m;
  }, [options]);

  // Drop selections that no longer exist (deleted, other account).
  const [seen, setSeen] = useState(transactions);
  if (seen !== transactions) {
    setSeen(transactions);
    const ids = new Set(transactions.map((t) => t.id));
    const next = new Set([...selected].filter((id) => ids.has(id)));
    if (next.size !== selected.size) setSelected(next);
  }

  // Server already filtered by the search; rows added optimistically are shown regardless.
  const visible = view;

  // Running balance (single-account register). The server computes it over the full history; the
  // balance just before the oldest loaded row anchors a walk over what's on screen, so pending
  // adds/edits/deletes are reflected immediately.
  const running = useMemo(() => {
    if (!accountId || transactions.length === 0) return null;
    const oldest = transactions.at(-1)!;
    let bal = (oldest.running ?? 0) - oldest.amount;
    const out = new Map<string, number>();
    for (let i = view.length - 1; i >= 0; i--) {
      bal += view[i]!.amount;
      out.set(view[i]!.id, bal);
    }
    return out;
  }, [view, transactions, accountId]);

  const blank = (): Draft => ({
    accountId: accountId ?? accounts.find((a) => !a.closed && a.onBudget)?.id ?? "",
    date: todayISO(),
    payee: "",
    categoryId: "",
    memo: "",
    outflow: "",
    inflow: "",
    flagColor: null,
    splits: [],
  });

  const fromTxn = (t: Txn): Draft => ({
    id: t.id,
    accountId: t.accountId,
    date: t.date,
    payee: t.transferAccountId ? TRANSFER_PREFIX + (accountById.get(t.transferAccountId)?.name ?? "") : (t.payeeName ?? ""),
    categoryId: t.subtransactions.length > 0 ? "split" : (t.categoryId ?? ""),
    memo: t.memo ?? "",
    outflow: t.amount < 0 ? centsToInput(-t.amount) : "",
    inflow: t.amount > 0 ? centsToInput(t.amount) : "",
    flagColor: t.flagColor,
    bankText: t.importedPayee,
    splits: t.subtransactions.map((s) => ({
      categoryId: s.categoryId ?? "",
      memo: s.memo ?? "",
      outflow: s.amount < 0 ? centsToInput(-s.amount) : "",
      inflow: s.amount > 0 ? centsToInput(s.amount) : "",
    })),
  });

  const save = async () => {
    if (!draft) return;
    const amount = amountOf(draft.outflow, draft.inflow);
    if (amount === null) return toast.error("Invalid amount");
    const transferAccount = draft.payee.startsWith(TRANSFER_PREFIX)
      ? accounts.find((a) => a.name === draft.payee.slice(TRANSFER_PREFIX.length))
      : undefined;
    const isSplit = draft.categoryId === "split";
    let splits: Array<{ amount: number; categoryId: string | null; memo: string | null }> | undefined;
    if (isSplit) {
      splits = [];
      for (const s of draft.splits) {
        const a = amountOf(s.outflow, s.inflow);
        if (a === null) return toast.error("Invalid split amount");
        splits.push({ amount: a, categoryId: s.categoryId || null, memo: s.memo || null });
      }
      const sum = splits.reduce((x, s) => x + s.amount, 0);
      if (sum !== amount) return toast.error(<MoneyText>{`Splits total ${formatMoney(sum)}, transaction is ${formatMoney(amount)}`}</MoneyText>);
    }
    const payload = {
      budgetId,
      accountId: draft.accountId,
      date: draft.date,
      amount,
      payeeName: transferAccount ? null : draft.payee || null,
      transferAccountId: transferAccount?.id ?? null,
      categoryId: isSplit ? null : draft.categoryId || null,
      memo: draft.memo || null,
      flagColor: draft.flagColor,
      splits,
    };
    // Build the row(s) as they will look, so the register updates immediately.
    const editing = draft.id ? view.find((t) => t.id === draft.id) : undefined;
    const tempId = `temp-${++opSeq}`;
    const account = accountById.get(draft.accountId);
    const row: Txn = {
      id: tempId,
      accountId: draft.accountId,
      accountName: account?.name ?? "",
      date: draft.date,
      amount,
      payeeId: null,
      payeeName: transferAccount ? TRANSFER_PREFIX + transferAccount.name : draft.payee || null,
      categoryId: isSplit ? null : draft.categoryId || null,
      categoryName: isSplit ? null : (categoryName.get(draft.categoryId) ?? null),
      memo: draft.memo || null,
      cleared: editing?.cleared ?? "UNCLEARED",
      approved: true,
      importedPayee: editing?.importedPayee ?? null,
      running: null,
      flagColor: draft.flagColor,
      transferAccountId: transferAccount?.id ?? null,
      transferTransactionId: null,
      subtransactions: (splits ?? []).map((sp, i) => ({
        id: `${tempId}-s${i}`,
        amount: sp.amount,
        categoryId: sp.categoryId,
        categoryName: sp.categoryId ? (categoryName.get(sp.categoryId) ?? null) : null,
        memo: sp.memo,
      })),
    };
    const add = [row];
    if (transferAccount) {
      add.push({
        ...row,
        id: `${tempId}-pair`,
        accountId: transferAccount.id,
        accountName: transferAccount.name,
        amount: -amount,
        payeeName: TRANSFER_PREFIX + (account?.name ?? ""),
        categoryId: null,
        categoryName: null,
        cleared: "UNCLEARED",
        flagColor: null,
        transferAccountId: draft.accountId,
        subtransactions: [],
      });
    }
    const hide = editing ? [editing.id, editing.transferTransactionId].filter(Boolean) as string[] : [];
    // Saving approves the row (and its transfer pair). Rows the server-side filters would leave out
    // ("Only unapproved", hidden reconciled) aren't shown, or they'd linger until the safety timeout.
    const shown = add.filter((t) => !(filters?.unapproved && t.approved) && !(filters?.hideReconciled && t.cleared === "RECONCILED"));
    const saved = draft;
    setDraft(null);
    await optimistic(
      { add: shown, hide },
      () =>
        saved.id
          ? updateTransactionAction({ data: { ...payload, id: saved.id } })
          : createTransactionAction({ data: payload }),
      () => setDraft(saved),
    );
  };

  const remove = async (id: string) => {
    const t = view.find((x) => x.id === id);
    setDraft(null);
    await optimistic({ hide: [id, t?.transferTransactionId].filter(Boolean) as string[] }, () =>
      deleteTransactionAction({ data: { id } }),
    );
  };

  const toggleCleared = (t: Txn) => {
    if (!canEdit || t.cleared === "RECONCILED") return;
    const cleared = t.cleared === "UNCLEARED" ? "CLEARED" : "UNCLEARED";
    return optimistic({ patch: { [t.id]: { cleared } } }, () => setClearedAction({ data: { id: t.id, cleared } }));
  };

  const bulk = async (patch: Omit<Parameters<typeof bulkUpdateTransactionsAction>[0]["data"], "budgetId" | "ids">, message: string) => {
    const ids = [...selected];
    const rows = view.filter((t) => selected.has(t.id));
    const op: Omit<Op, "key"> = { patch: {} };
    if (patch.delete) {
      op.hide = rows.flatMap((t) => [t.id, t.transferTransactionId].filter(Boolean) as string[]);
      setSelected(new Set());
    } else {
      for (const t of rows) {
        const p: Partial<Txn> = {};
        const categorizable = !t.transferAccountId && t.subtransactions.length === 0 && accountById.get(t.accountId)?.onBudget;
        if (patch.categoryId !== undefined && categorizable) {
          p.categoryId = patch.categoryId;
          p.categoryName = patch.categoryId ? (categoryName.get(patch.categoryId) ?? null) : null;
        }
        if (patch.memo !== undefined) p.memo = patch.memo || null;
        if (patch.flagColor !== undefined) p.flagColor = patch.flagColor;
        if (patch.cleared && t.cleared !== "RECONCILED") p.cleared = patch.cleared;
        op.patch![t.id] = p;
      }
    }
    await optimistic(op, async () => {
      await bulkUpdateTransactionsAction({ data: { budgetId, ids, ...patch } });
      toast.success(message.replace("{n}", `${ids.length} transaction${ids.length === 1 ? "" : "s"}`));
    });
  };

  const setFlag = (t: Txn, flagColor: FlagColor | null) =>
    optimistic({ patch: { [t.id]: { flagColor } } }, () =>
      bulkUpdateTransactionsAction({ data: { budgetId, ids: [t.id], flagColor } }),
    );

  const approve = (ids: string[]) => {
    const rows = view.filter((t) => ids.includes(t.id) && !t.approved);
    if (rows.length === 0) return;
    return optimistic({ patch: Object.fromEntries(rows.map((t) => [t.id, { approved: true }])) }, async () => {
      await approveTransactionsAction({ data: { budgetId, ids: rows.map((t) => t.id) } });
      if (rows.length > 1) toast.success(`Approved ${rows.length} transactions`);
    });
  };
  const approveAll = async () => {
    if (!accountId) return approve(view.filter((t) => !t.approved).map((t) => t.id));
    const rows = view.filter((t) => !t.approved);
    await optimistic({ patch: Object.fromEntries(rows.map((t) => [t.id, { approved: true }])) }, async () => {
      const r = await approveTransactionsAction({ data: { budgetId, accountId } });
      toast.success(`Approved ${r.approved} transaction${r.approved === 1 ? "" : "s"}`);
    });
  };
  const edit = async (t: Txn, event: MouseEvent<HTMLElement>) => {
    if (!canEdit || isTemp(t) || event.detail > 1) return;
    const field = (event.target as Element).closest<HTMLElement>("[data-field]")?.dataset.field as EditField | undefined;
    if (t.cleared === "RECONCILED") {
      if (!confirm("This transaction is reconciled. Unlock it to edit? Your reconciled balance may change.")) return;
      try {
        await unlockTransactionAction({ data: { id: t.id } });
      } catch (err) {
        return toast.error(err instanceof Error ? err.message : "Failed to unlock");
      }
      await router.invalidate();
    }
    setEditField(field);
    setDraft(fromTxn(t));
  };

  const allSelected = visible.length > 0 && visible.every((t) => isTemp(t) || selected.has(t.id));
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(visible.filter((t) => !isTemp(t)).map((t) => t.id)));
  const toggleOne = (id: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const cols = showCategory ? 10 : 9;
  // Phones get a list of rows and edit a transaction in a bottom sheet instead of the wide table.
  const phone = useMediaQuery("(max-width: 767px)");
  const selectedTotal = view.filter((t) => selected.has(t.id)).reduce((s, t) => s + t.amount, 0);

  return (
    <div className="card relative flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-3 md:h-16 md:flex-nowrap md:px-5 md:py-0">
        {canEdit && (
              <button
                onClick={() => setDraft(blank())}
                disabled={accounts.length === 0 || !!(draft && !draft.id)}
                className="flex h-9 items-center gap-1.5 rounded-full bg-brand px-4 text-[13px] font-semibold text-brand-ink transition-[filter] hover:brightness-110 disabled:opacity-50"
              >
                <Plus className="size-4" strokeWidth={2.5} /> <span className="whitespace-nowrap max-sm:hidden">Add transaction</span><span className="sm:hidden">Add</span>
              </button>
            )}
            {canEdit &&
              toolbarActions?.map((a) => (
                <button
                  key={a.label}
                  onClick={a.onClick}
                  className="flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold text-ink-2 hover:bg-surface-3 hover:text-ink"
                >
                  {a.icon}
                  {a.label}
                </button>
              ))}
            {canEdit && (
              <>
                <span className="mx-1 h-5 w-px bg-line" />
                <HistoryControls budgetId={budgetId} canEdit={canEdit} />
              </>
            )}
            <div className="ml-auto" />
            {filters && onFiltersChange && (
              <DropdownMenu>
                <DropdownMenuTrigger
                  className={cn(
                    "flex h-8 items-center gap-1 rounded-full px-3 text-[13px] font-semibold text-ink-2 hover:bg-surface-3 hover:text-ink data-[state=open]:bg-surface-3",
                    (filters.unapproved || filters.hideReconciled) && "text-brand",
                  )}
                >
                  View
                  {(filters.unapproved || filters.hideReconciled) && (
                    <span className="rounded-full bg-brand px-1.5 text-[11px] leading-4 text-brand-ink">
                      {Number(filters.unapproved) + Number(filters.hideReconciled)}
                    </span>
                  )}
                  <ChevronDown className="size-3.5" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-52 rounded-xl p-1">
                  <DropdownMenuCheckboxItem
                    checked={filters.unapproved}
                    onCheckedChange={(v) => onFiltersChange({ ...filters, unapproved: !!v })}
                    className="rounded-lg text-[13px]"
                  >
                    Only unapproved
                  </DropdownMenuCheckboxItem>
                  <DropdownMenuCheckboxItem
                    checked={filters.hideReconciled}
                    onCheckedChange={(v) => onFiltersChange({ ...filters, hideReconciled: !!v })}
                    className="rounded-lg text-[13px]"
                  >
                    Hide reconciled
                  </DropdownMenuCheckboxItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <label className="flex h-9 w-full items-center gap-2 rounded-full bg-surface px-3.5 ring-1 ring-line focus-within:ring-brand max-md:order-last md:w-64">
              <Search className="size-4 text-ink-3" />
              <input
                value={query}
                onChange={(e) => typeQuery(e.target.value)}
                placeholder="Search transactions"
                className="w-full bg-transparent text-[13px] outline-none placeholder:text-ink-3"
              />
              {query && (
                <button onClick={() => typeQuery("")} className="text-ink-3 hover:text-ink" aria-label="Clear search">
                  <X className="size-3.5" />
                </button>
              )}
            </label>
      </div>

      {selected.size > 0 && canEdit && (
          <BulkBar
            count={selected.size}
            total={selectedTotal}
            options={options}
            onClear={() => setSelected(new Set())}
            onCategory={(id, name) => bulk({ categoryId: id }, `Categorized {n} as ${name}`)}
            onMemo={(memo) => bulk({ memo }, "Updated memo on {n}")}
            onFlag={(flagColor) => bulk({ flagColor }, flagColor ? "Flagged {n}" : "Removed flag from {n}")}
            onCleared={(cleared) => bulk({ cleared }, cleared === "CLEARED" ? "Cleared {n}" : "Uncleared {n}")}
            onDelete={() => bulk({ delete: true }, "Deleted {n}")}
            onApprove={view.some((t) => selected.has(t.id) && !t.approved) ? () => approve([...selected]) : undefined}
          />
      )}

      {unapprovedCount > 0 && (
        <div className="flex h-10 items-center gap-3 border-b border-line bg-surface-2 px-4 text-[13px] shadow-[inset_3px_0_0_var(--color-brand)] md:px-6">
          <span className="font-semibold text-ink">
            {`${unapprovedCount} transaction${unapprovedCount === 1 ? "" : "s"} to approve`}
          </span>
          {filters && onFiltersChange && (
            <button
              onClick={() => onFiltersChange({ ...filters, unapproved: !filters.unapproved })}
              className="font-semibold text-ink-2 underline-offset-2 hover:text-ink hover:underline"
            >
              {filters.unapproved ? "Show all transactions" : "Review"}
            </button>
          )}
          {canEdit && (
            <button
              onClick={approveAll}
              className="ml-auto flex items-center gap-1 rounded-md px-2 py-0.5 font-semibold text-brand hover:bg-surface-3"
            >
              <CheckCheck className="size-3.5" /> Approve all
            </button>
          )}
        </div>
      )}

      <div className={cn("min-h-0 flex-1 overflow-y-auto", selected.size > 0 && canEdit && "pb-24")}>
        {phone ? (
          <ul className="text-sm">
            {visible.map((t) => (
              <PhoneRow
                key={t.id}
                t={t}
                showAccount={showAccount}
                showCategory={showCategory}
                tracking={isTracking(t.accountId)}
                balance={running?.get(t.id)}
                canEdit={canEdit}
                selected={selected.has(t.id)}
                selecting={selected.size > 0}
                onToggleSelect={() => toggleOne(t.id)}
                onEdit={(e) => edit(t, e)}
                onApprove={() => approve([t.id])}
                onToggleCleared={() => toggleCleared(t)}
              />
            ))}
          </ul>
        ) : (
        <table className="w-full min-w-[60rem] table-fixed border-collapse text-sm">
          <colgroup>
            <col className="w-11" />
            <col className="w-9" />
            {showAccount && <col className="w-[13%]" />}
            <col className="w-24" />
            <col className="w-[18%]" />
            {showCategory && <col className="w-[18%]" />}
            <col />
            <col className="w-28" />
            <col className="w-28" />
            {!showAccount && <col className="w-32" />}
            <col className="w-10" />
          </colgroup>
          <thead className="sticky top-0 z-10 bg-surface">
            <tr className="border-b border-line text-left text-[11px] font-medium uppercase tracking-[0.06em] text-ink-3">
              <th className="py-2.5 pl-6">
                {canEdit && <Checkbox checked={allSelected} indeterminate={!allSelected && selected.size > 0} onChange={toggleAll} label="Select all" />}
              </th>
              <th className="py-2.5" aria-label="Flag">
                <span className="mx-auto flex size-6 items-center justify-center">
                  <Flag className="size-3.5" />
                </span>
              </th>
              {showAccount && <th className={cn("py-2.5", editableCellInset)}>Account</th>}
              <th className={cn("py-2.5", editableCellInset)}>Date</th>
              <th className={cn("py-2.5", editableCellInset)}>Payee</th>
              {showCategory && <th className={cn("py-2.5", editableCellInset)}>Category</th>}
              <th className={cn("py-2.5", editableCellInset)}>Memo</th>
              <th className={cn("py-2.5 text-right", editableCellInset)}>Outflow</th>
              <th className={cn("py-2.5 text-right", editableCellInset)}>Inflow</th>
              {!showAccount && <th className="py-2.5 pr-3 text-right">Balance</th>}
              <th className="py-2.5 pr-6" aria-label="Cleared" />
            </tr>
          </thead>
          <tbody>
            {draft && !draft.id && (
              <DraftRows budgetId={budgetId} draft={draft} setDraft={setDraft} accounts={accounts} options={options} showAccount={showAccount} showCategory={showCategory} cols={cols} onSave={save} onCancel={() => setDraft(null)} />
            )}
            {visible.map((t) =>
              draft?.id === t.id ? (
                <DraftRows
                  budgetId={budgetId}
                  key={t.id}
                  initialField={editField}
                  draft={draft}
                  setDraft={setDraft}
                  accounts={accounts}
                  options={options}
                  showAccount={showAccount}
                  showCategory={showCategory}
                  cols={cols}
                  onSave={save}
                  onCancel={() => setDraft(null)}
                  onDelete={() => remove(t.id)}
                />
              ) : (
                <Fragment key={t.id}>
                  <tr
                    className={cn(
                      "group/row h-10 border-b border-line transition-colors",
                      selected.has(t.id) ? "bg-brand-soft" : "hover:bg-surface-2",
                      canEdit && !isTemp(t) && "cursor-pointer",
                    )}
                    onClick={(event) => edit(t, event)}
                  >
                    {/* Unapproved (imported, not yet in the budget): a thin accent bar on the left edge. */}
                    <td className={cn("pl-6", !t.approved && "shadow-[inset_3px_0_0_var(--color-brand)]")} onClick={(e) => e.stopPropagation()}>
                      {canEdit && !isTemp(t) && <Checkbox checked={selected.has(t.id)} onChange={() => toggleOne(t.id)} label="Select transaction" />}
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <FlagPicker value={t.flagColor} disabled={!canEdit || isTemp(t)} onChange={(c) => setFlag(t, c)} />
                    </td>
                    {showAccount && <td data-field="account" className={cn("truncate text-ink-2", editableCellInset)}>{t.accountName}</td>}
                    <td data-field="date" className={cn("tabular-nums text-ink-2", editableCellInset)}>{formatDate(t.date)}</td>
                    <td data-field="payee" className={cn("truncate font-medium", editableCellInset)} title={t.importedPayee ? `Bank: ${t.importedPayee}` : undefined}>
                      {t.transferAccountId && <ArrowLeftRight className="mr-1.5 inline size-3.5 text-ink-3" />}
                      {t.payeeName}
                      {bankText(t) && <span className="ml-1.5 text-[12px] font-normal text-ink-3">{bankText(t)}</span>}
                    </td>
                    {showCategory && (
                    <td data-field="category" className={cn("truncate", editableCellInset)}>
                      {isTracking(t.accountId) ? null : t.subtransactions.length > 0 ? (
                        <span className="inline-flex items-center gap-1 text-ink-2">
                          <Split className="size-3.5" /> Split ({t.subtransactions.length})
                        </span>
                      ) : t.categoryName ? (
                        <span className="text-ink-2">{t.categoryName}</span>
                      ) : t.transferAccountId ? null : (
                        <span className="inline-flex items-center rounded-md bg-warn/15 px-1.5 py-0.5 text-[12px] font-semibold text-warn-ink dark:text-warn">
                          Needs category
                        </span>
                      )}
                    </td>
                    )}
                    <td data-field="memo" className={cn("truncate text-ink-3", editableCellInset)}>{t.memo}</td>
                    <td data-field="outflow" className={cn("text-right tabular-nums", editableCellInset)}>{t.amount < 0 ? money(-t.amount) : ""}</td>
                    <td data-field="inflow" className={cn("text-right tabular-nums text-brand", editableCellInset)}>{t.amount > 0 ? money(t.amount) : ""}</td>
                    {!showAccount && (
                      <td className={cn("pr-3 text-right tabular-nums", (running?.get(t.id) ?? 0) < 0 ? "text-neg" : "text-ink-3")}>
                        {money(running?.get(t.id) ?? 0)}
                      </td>
                    )}
                    <td className="pr-6 text-center" onClick={(e) => e.stopPropagation()}>
                      {!t.approved && canEdit ? (
                        <button
                          type="button"
                          title="Approve"
                          aria-label="Approve"
                          onClick={() => approve([t.id])}
                          className="inline-flex size-[22px] items-center justify-center rounded-full text-brand ring-[1.5px] ring-brand ring-inset transition-colors hover:bg-brand hover:text-brand-ink"
                        >
                          <Check className="size-3.5" strokeWidth={3} />
                        </button>
                      ) : (
                        <ClearedToggle status={t.cleared} disabled={!canEdit || isTemp(t)} onToggle={() => toggleCleared(t)} />
                      )}
                    </td>
                  </tr>
                  {t.subtransactions.map((s) => (
                    <tr key={s.id} className="h-8 border-b border-line/60 text-[13px] text-ink-3">
                      <td />
                      <td />
                      {showAccount && <td />}
                      <td />
                      <td />
                      {showCategory && <td className="truncate pr-3 pl-3">↳ {s.categoryName ?? "Needs category"}</td>}
                      <td className="truncate pr-3">{s.memo}</td>
                      <td className="pr-3 text-right tabular-nums">{s.amount < 0 ? money(-s.amount) : ""}</td>
                      <td className="pr-3 text-right tabular-nums">{s.amount > 0 ? money(s.amount) : ""}</td>
                      {!showAccount && <td />}
                      <td />
                    </tr>
                  ))}
                </Fragment>
              ),
            )}
          </tbody>
        </table>
        )}
        {page.hasMore && (
          <div className="flex justify-center py-4">
            <button
              onClick={onLoadMore}
              className="rounded-lg px-4 py-2 text-[13px] font-semibold text-brand ring-1 ring-line hover:bg-surface-2"
            >
              Load older transactions ({(page.total - transactions.length).toLocaleString()} more)
            </button>
          </div>
        )}
        {visible.length === 0 && (!draft || phone) && (
          <div className="py-20 text-center">
            <div className="text-[15px] font-semibold">{query ? "No matching transactions" : "No transactions yet"}</div>
            {!query && canEdit && <div className="mt-1 text-[13px] text-ink-3">Add one to get started.</div>}
          </div>
        )}
      </div>

      {phone && (
        <Sheet open={!!draft} onOpenChange={(o) => !o && setDraft(null)}>
          <SheetContent
            side="bottom"
            showCloseButton={false}
            aria-describedby={undefined}
            // Don't focus the first field: it would open its list and the phone keyboard.
            onOpenAutoFocus={(e) => e.preventDefault()}
            className="max-h-[92svh] gap-0 overflow-y-auto rounded-t-2xl p-0 pb-[env(safe-area-inset-bottom)]"
          >
            <div className="sticky top-0 z-10 bg-surface px-5 pb-3 pt-2">
              <div aria-hidden className="mx-auto mb-3 h-1 w-10 rounded-full bg-line" />
              <div className="flex items-center justify-between gap-3">
                <SheetTitle className="text-[17px] font-bold">{draft?.id ? "Edit transaction" : "Add transaction"}</SheetTitle>
                <SheetClose className="-mr-2 flex size-9 items-center justify-center rounded-full text-ink-3 hover:bg-surface-3 hover:text-ink" aria-label="Close">
                  <X className="size-5" />
                </SheetClose>
              </div>
            </div>
            {draft && (
              <DraftRows
                stacked
                budgetId={budgetId}
                draft={draft}
                setDraft={setDraft}
                accounts={accounts}
                options={options}
                showAccount={showAccount}
                showCategory={showCategory}
                cols={cols}
                onSave={save}
                onCancel={() => setDraft(null)}
                onDelete={draft.id ? () => remove(draft.id!) : undefined}
              />
            )}
          </SheetContent>
        </Sheet>
      )}

      <div className="flex h-10 items-center border-t border-line px-4 text-[12px] text-ink-3 md:px-6">
        {page.hasMore ? `Showing ${transactions.length.toLocaleString()} of ` : ""}
        {page.total.toLocaleString()} transaction{page.total === 1 ? "" : "s"}
        {serverQuery && ` matching “${serverQuery}”`}
      </div>
    </div>
  );
}

function amountOf(outflow: string, inflow: string): number | null {
  const out = parseMoney(outflow);
  const inn = parseMoney(inflow);
  if (out === null || inn === null) return null;
  return inn - out;
}

// ─── Small controls ─────────────────────────────────────────────────────────

function Checkbox({
  checked,
  indeterminate,
  onChange,
  label,
}: {
  checked: boolean;
  indeterminate?: boolean;
  onChange: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={indeterminate ? "mixed" : checked}
      aria-label={label}
      onClick={onChange}
      className={cn(
        "flex size-4 items-center justify-center rounded-[5px] ring-1 transition-colors",
        checked || indeterminate ? "bg-brand text-brand-ink ring-brand" : "ring-ink-3/50 hover:ring-ink-2",
      )}
    >
      {checked ? <Check className="size-3" strokeWidth={3.5} /> : indeterminate ? <span className="h-0.5 w-2 rounded bg-current" /> : null}
    </button>
  );
}

function ClearedToggle({ status, disabled, onToggle }: { status: Txn["cleared"]; disabled: boolean; onToggle: () => void }) {
  const title = status === "RECONCILED" ? "Reconciled" : status === "CLEARED" ? "Cleared" : "Uncleared";
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={disabled || status === "RECONCILED"}
      onClick={onToggle}
      className={cn(
        "inline-flex size-[18px] items-center justify-center rounded-full transition-colors",
        status === "CLEARED" && "bg-brand text-brand-ink",
        status === "RECONCILED" && "bg-ink-2 text-page",
        status === "UNCLEARED" && "text-ink-3 ring-1 ring-inset ring-ink-3/40 hover:ring-brand",
      )}
    >
      {status === "RECONCILED" ? (
        <Lock className="size-2.5" strokeWidth={3} />
      ) : (
        <span className={cn("text-[10px] font-bold leading-none", status === "UNCLEARED" && "opacity-70")}>C</span>
      )}
    </button>
  );
}

function FlagPicker({ value, disabled, onChange }: { value: FlagColor | null; disabled: boolean; onChange: (c: FlagColor | null) => void }) {
  const [open, setOpen] = useState(false);
  const icon = (
    <Flag
      className={cn("size-3.5", value ? cn(flagClass(value), "fill-current") : "text-ink-3/40")}
      strokeWidth={2.25}
    />
  );
  if (disabled) return <span className="mx-auto flex size-6 items-center justify-center">{value ? icon : null}</span>;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={value ? `Flag: ${value.toLowerCase()}` : "Add flag"}
          className={cn(
            "mx-auto flex size-6 items-center justify-center rounded-md hover:bg-surface-3",
            !value && "opacity-0 focus-visible:opacity-100 group-hover/row:opacity-100 data-[state=open]:opacity-100",
          )}
        >
          {icon}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto rounded-xl p-1.5">
        <FlagSwatches
          value={value}
          onPick={(c) => {
            setOpen(false);
            onChange(c);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

function FlagSwatches({ value, onPick }: { value: FlagColor | null; onPick: (c: FlagColor | null) => void }) {
  return (
    <div className="flex items-center gap-0.5">
      {FLAGS.map((f) => (
        <button
          key={f.color}
          type="button"
          title={f.label}
          onClick={() => onPick(f.color)}
          className={cn("flex size-7 items-center justify-center rounded-md hover:bg-surface-3", value === f.color && "bg-surface-3")}
        >
          <Flag className={cn("size-4 fill-current", f.className)} strokeWidth={2.25} />
        </button>
      ))}
      <span className="mx-1 h-5 w-px bg-line" />
      <button type="button" title="No flag" onClick={() => onPick(null)} className="flex size-7 items-center justify-center rounded-md text-ink-3 hover:bg-surface-3 hover:text-ink">
        <X className="size-4" />
      </button>
    </div>
  );
}

/**
 * One transaction on a phone: payee and amount on the first line; date, category or account, and
 * memo below. Tap to edit; the checkbox selects for bulk actions.
 */
function PhoneRow({
  t,
  showAccount,
  showCategory,
  tracking,
  balance,
  canEdit,
  selected,
  selecting,
  onToggleSelect,
  onEdit,
  onApprove,
  onToggleCleared,
}: {
  t: Txn;
  showAccount: boolean;
  showCategory: boolean;
  tracking: boolean;
  balance: number | undefined;
  canEdit: boolean;
  selected: boolean;
  selecting: boolean;
  onToggleSelect: () => void;
  onEdit: (e: MouseEvent<HTMLElement>) => void;
  onApprove: () => void;
  onToggleCleared: () => void;
}) {
  const money = useMoney();
  const editable = canEdit && !isTemp(t);
  const category = !showCategory || tracking ? null : t.subtransactions.length > 0 ? (
    <span className="inline-flex items-center gap-1">
      <Split className="size-3" /> Split ({t.subtransactions.length})
    </span>
  ) : t.categoryName ? (
    t.categoryName
  ) : t.transferAccountId ? null : (
    <span className="font-semibold text-warn">Needs category</span>
  );
  const details = [
    <span key="d" className="tabular-nums">{formatDate(t.date)}</span>,
    showAccount ? <span key="a">{t.accountName}</span> : null,
    category ? <span key="c">{category}</span> : null,
  ].filter(Boolean);
  const bank = bankText(t);

  return (
    <li
      className={cn(
        "flex items-center gap-3 border-b border-line px-4 py-2.5",
        selected ? "bg-brand-soft" : "active:bg-surface-2",
        !t.approved && "shadow-[inset_3px_0_0_var(--color-brand)]",
        editable && "cursor-pointer",
      )}
      onClick={(e) => (selecting && editable ? onToggleSelect() : onEdit(e))}
    >
      {editable && (
        <div className="-m-2 flex p-2" onClick={(e) => e.stopPropagation()}>
          <Checkbox checked={selected} onChange={onToggleSelect} label="Select transaction" />
        </div>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span data-field="payee" className="min-w-0 flex-1 truncate font-medium">
            {t.flagColor && <Flag className={cn("mr-1 inline size-3 -translate-y-px fill-current", flagClass(t.flagColor))} />}
            {t.transferAccountId && <ArrowLeftRight className="mr-1 inline size-3.5 text-ink-3" />}
            {t.payeeName}
          </span>
          <span data-field={t.amount > 0 ? "inflow" : "outflow"} className={cn("shrink-0 font-semibold tabular-nums", t.amount > 0 && "text-brand")}>
            {t.amount > 0 ? "+" : ""}
            {money(t.amount)}
          </span>
        </div>
        <div className="mt-0.5 flex items-baseline gap-2 text-[12px] text-ink-3">
          <span className="flex min-w-0 flex-1 items-baseline gap-1.5 truncate">
            {details.map((d, i) => (
              <Fragment key={i}>
                {i > 0 && <span aria-hidden>·</span>}
                {d}
              </Fragment>
            ))}
          </span>
          {balance !== undefined && (
            <span className={cn("shrink-0 tabular-nums", balance < 0 && "text-neg")}>{money(balance)}</span>
          )}
        </div>
        {bank && <div className="mt-0.5 truncate text-[11px] uppercase tracking-wide text-ink-3/80">{bank}</div>}
        {t.memo && <div data-field="memo" className="mt-0.5 truncate text-[12px] text-ink-3">{t.memo}</div>}
      </div>
      <div className="-m-2 flex shrink-0 p-2" onClick={(e) => e.stopPropagation()}>
        {!t.approved && canEdit ? (
          <button
            type="button"
            title="Approve"
            aria-label="Approve"
            onClick={onApprove}
            className="inline-flex size-7 items-center justify-center rounded-full text-brand ring-[1.5px] ring-brand ring-inset transition-colors hover:bg-brand hover:text-brand-ink"
          >
            <Check className="size-4" strokeWidth={3} />
          </button>
        ) : (
          <ClearedToggle status={t.cleared} disabled={!canEdit || isTemp(t)} onToggle={onToggleCleared} />
        )}
      </div>
    </li>
  );
}

// ─── Bulk actions ───────────────────────────────────────────────────────────

function BulkBar({
  count,
  total,
  options,
  onClear,
  onCategory,
  onMemo,
  onFlag,
  onCleared,
  onDelete,
  onApprove,
}: {
  count: number;
  total: number;
  options: Options;
  onClear: () => void;
  onCategory: (id: string, name: string) => void;
  onMemo: (memo: string) => void;
  onFlag: (c: FlagColor | null) => void;
  onCleared: (c: "CLEARED" | "UNCLEARED") => void;
  onDelete: () => void;
  onApprove?: () => void;
}) {
  const money = useMoney();
  const [open, setOpen] = useState<"category" | "flag" | "more" | null>(null);
  const [moreView, setMoreView] = useState<"menu" | "memo" | "delete">("menu");
  const [memo, setMemo] = useState("");
  const [q, setQ] = useState("");
  const plural = count === 1 ? "" : "s";
  const menuItem = "flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] hover:bg-surface-3";
  const closeMore = () => {
    setOpen(null);
    setMoreView("menu");
  };

  return (
    <FloatingBar>
      <button onClick={onClear} className={floatingBtn} aria-label="Clear selection">
        <X className="size-4" />
        <span className="whitespace-nowrap">
          {count}<span className="max-sm:hidden"> Transaction{plural}</span>
          <span className="ml-1.5 font-normal text-surface/60 tabular-nums max-sm:hidden">{money(total)}</span>
        </span>
      </button>
      <FloatingDivider />

      <Popover open={open === "category"} onOpenChange={(o) => setOpen(o ? "category" : null)}>
        <PopoverTrigger className={floatingBtn}>
          <SquareCheck className="size-4" /> <span className="max-sm:sr-only">Categorize</span>
        </PopoverTrigger>
        <PopoverContent side="top" align="start" sideOffset={10} className="w-64 p-0">
          <div className="border-b border-line p-2">
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a category" className="h-8 w-full rounded-md bg-surface-2 px-2 text-[13px] outline-none ring-1 ring-line focus:ring-brand" />
          </div>
          <div className="max-h-72 overflow-y-auto p-1">
            {options.categoryGroups.map((g) => {
              const cats = g.categories.filter((c) => !q || c.name.toLowerCase().includes(q.toLowerCase()));
              if (cats.length === 0) return null;
              return (
                <div key={g.id}>
                  <div className="px-2 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-3">{g.name}</div>
                  {cats.map((c) => (
                    <button
                      key={c.id}
                      onClick={() => {
                        setOpen(null);
                        setQ("");
                        onCategory(c.id, c.name);
                      }}
                      className="flex h-8 w-full items-center rounded-md px-2 text-left text-[13px] hover:bg-surface-3"
                    >
                      {c.name}
                    </button>
                  ))}
                </div>
              );
            })}
          </div>
          <div className="border-t border-line px-3 py-2 text-[11px] text-ink-3">Transfers and splits keep their categories.</div>
        </PopoverContent>
      </Popover>

      <Popover open={open === "flag"} onOpenChange={(o) => setOpen(o ? "flag" : null)}>
        <PopoverTrigger className={floatingBtn}>
          <Flag className="size-4 fill-current" /> <span className="max-sm:sr-only">Flag</span>
        </PopoverTrigger>
        <PopoverContent side="top" align="center" sideOffset={10} className="w-auto rounded-xl p-1.5">
          <FlagSwatches
            value={null}
            onPick={(c) => {
              setOpen(null);
              onFlag(c);
            }}
          />
        </PopoverContent>
      </Popover>

      {onApprove && (
        <button className={floatingBtn} onClick={onApprove}>
          <CheckCheck className="size-4" /> <span className="max-sm:sr-only">Approve</span>
        </button>
      )}
      <FloatingDivider />

      <Popover open={open === "more"} onOpenChange={(o) => (o ? setOpen("more") : closeMore())}>
        <PopoverTrigger className={floatingBtn}>
          <MoreHorizontal className="size-4" /> <span className="max-sm:sr-only">More</span>
        </PopoverTrigger>
        <PopoverContent side="top" align="end" sideOffset={10} className="w-64 p-1">
          {moreView === "menu" && (
            <>
              <button className={menuItem} onClick={() => setMoreView("memo")}>
                <StickyNote className="size-4 text-ink-3" /> Set memo
              </button>
              <button className={menuItem} onClick={() => (closeMore(), onCleared("CLEARED"))}>
                <CircleCheck className="size-4 text-ink-3" /> Mark cleared
              </button>
              <button className={menuItem} onClick={() => (closeMore(), onCleared("UNCLEARED"))}>
                <Circle className="size-4 text-ink-3" /> Mark uncleared
              </button>
              <div className="my-1 h-px bg-line" />
              <button className={cn(menuItem, "text-neg hover:bg-neg-soft")} onClick={() => setMoreView("delete")}>
                <Trash2 className="size-4" /> Delete
              </button>
            </>
          )}
          {moreView === "memo" && (
            <form
              className="p-2"
              onSubmit={(e) => {
                e.preventDefault();
                closeMore();
                onMemo(memo);
                setMemo("");
              }}
            >
              <label className="mb-1.5 block text-[12px] font-semibold text-ink-2">Set memo on {count} transaction{plural}</label>
              <input autoFocus value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="Leave empty to clear" className="h-9 w-full rounded-lg bg-surface-2 px-2.5 text-[13px] outline-none ring-1 ring-line focus:ring-brand" />
              <div className="mt-2.5 flex justify-end gap-2">
                <button type="button" onClick={() => setMoreView("menu")} className="rounded-lg px-3 py-1.5 text-[13px] font-semibold text-ink-2 hover:bg-surface-3">
                  Back
                </button>
                <button className="rounded-lg bg-brand px-3 py-1.5 text-[13px] font-bold text-brand-ink hover:brightness-110">Apply</button>
              </div>
            </form>
          )}
          {moreView === "delete" && (
            <div className="p-2">
              <p className="text-[13px] font-medium">
                Delete {count} transaction{plural}?
              </p>
              <p className="mt-1 text-[12px] text-ink-3">Transfers are deleted on both sides.</p>
              <div className="mt-3 flex justify-end gap-2">
                <button onClick={() => setMoreView("menu")} className="rounded-lg px-3 py-1.5 text-[13px] font-semibold text-ink-2 hover:bg-surface-3">
                  Cancel
                </button>
                <button
                  autoFocus
                  onClick={() => {
                    closeMore();
                    onDelete();
                  }}
                  className="rounded-lg bg-neg px-3 py-1.5 text-[13px] font-bold text-neg-ink hover:brightness-110"
                >
                  Delete
                </button>
              </div>
            </div>
          )}
        </PopoverContent>
      </Popover>
    </FloatingBar>
  );
}

// ─── Editing ────────────────────────────────────────────────────────────────

function CategoryPicker({
  value,
  onChange,
  options,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  options: RegisterOption[];
  disabled?: boolean;
}) {
  return (
    <RegisterCombobox
      field="category"
      label="Category"
      className={inputCls}
      value={value}
      options={options}
      disabled={disabled}
      onCommit={(id, row) => {
        onChange(id);
        focusInput(row, "memo");
      }}
    />
  );
}

const inputCls =
  "block h-8 w-full rounded-md border border-line bg-surface px-2 text-sm outline-none transition-shadow focus:border-brand focus:ring-[3px] focus:ring-brand/20";

function DraftRows({
  budgetId,
  draft,
  initialField,
  setDraft,
  accounts,
  options,
  showAccount,
  showCategory,
  cols,
  onSave,
  onCancel,
  onDelete,
  stacked,
}: {
  budgetId: string;
  draft: Draft;
  initialField?: EditField;
  setDraft: (d: Draft) => void;
  accounts: Account[];
  options: Options;
  showAccount: boolean;
  showCategory: boolean;
  cols: number;
  onSave: () => void;
  onCancel: () => void;
  onDelete?: () => void;
  /** Phone layout: one labelled field per line, for the bottom sheet. */
  stacked?: boolean;
}) {
  const money = useMoney();
  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });
  const rowRef = useRef<HTMLElement>(null);
  const [startField] = useState(() => initialField ?? (draft.id ? (draft.inflow ? "inflow" : "outflow") : "payee"));
  useEffect(() => {
    // On a phone, focusing a field would open the keyboard over the sheet before you've seen it.
    if (stacked) return;
    if (!focusInput(rowRef.current, startField)) focusInput(rowRef.current, "memo");
  }, [startField, stacked]);
  const account = accounts.find((a) => a.id === draft.accountId);
  const transferTo = draft.payee.startsWith(TRANSFER_PREFIX)
    ? accounts.find((a) => a.name === draft.payee.slice(TRANSFER_PREFIX.length))
    : undefined;
  const categoryDisabled = !account?.onBudget || (transferTo?.onBudget ?? false);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.defaultPrevented || e.nativeEvent.isComposing) return;
    if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
      e.preventDefault();
      onSave();
    }
    if (e.key === "Escape") onCancel();
  };
  const startSplit = () => set({
    categoryId: "split",
    splits: draft.splits.length ? draft.splits : [
      { categoryId: draft.categoryId, memo: "", outflow: draft.outflow, inflow: draft.inflow },
      { categoryId: "", memo: "", outflow: "", inflow: "" },
    ],
  });
  // Learned suggestion for the typed payee (same matcher as imports). Fills the category only if
  // it's empty, and offers the alternatives as one-click chips.
  const [suggestion, setSuggestion] = useState<{
    payee: string;
    categoryId: string | null;
    byRule: boolean;
    alternatives: Array<{ id: string; name: string }>;
  } | null>(null);
  const suggestTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suggestionVersion = useRef(0);
  useEffect(() => () => {
    if (suggestTimer.current) clearTimeout(suggestTimer.current);
    suggestionVersion.current++;
  }, []);
  const draftRef = useRef(draft);
  useEffect(() => {
    draftRef.current = draft;
  });
  const setPayee = (payee: string) => {
    set({ payee });
    requestSuggestion(payee);
  };
  // Rules can depend on the amount, so the suggestion is refreshed when the amount changes too.
  // A category the user picked is kept; one that came from a suggestion is replaced.
  const suggestedRef = useRef<string | null>(null);
  const requestSuggestion = (payee: string) => {
    const version = ++suggestionVersion.current;
    if (suggestTimer.current) clearTimeout(suggestTimer.current);
    const name = payee.trim();
    if (!name || name.startsWith(TRANSFER_PREFIX) || !account?.onBudget) return setSuggestion(null);
    suggestTimer.current = setTimeout(async () => {
      try {
        const d = draftRef.current;
        const r = await suggestCategoryAction({
          data: { budgetId, accountId: d.accountId || null, payeeName: name, amount: amountOf(d.outflow, d.inflow), date: d.date },
        });
        if (version !== suggestionVersion.current || draftRef.current.payee.trim() !== name) return;
        setSuggestion({ payee: name, ...r });
        const cur = draftRef.current.categoryId;
        if (r.categoryId && (!cur || cur === suggestedRef.current) && cur !== "split") {
          suggestedRef.current = r.categoryId;
          setDraft({ ...draftRef.current, categoryId: r.categoryId });
        }
      } catch {
        /* suggestions are best-effort */
      }
    }, 200);
  };
  const payeeOptions = useMemo(() => {
    const transfers = accounts.filter((a) => !a.closed && a.id !== draft.accountId).map((a) => {
      const name = TRANSFER_PREFIX + a.name;
      return { value: name, label: name, group: "Transfers" };
    });
    const transferNames = new Set(transfers.map((option) => option.value));
    return [
      ...transfers,
      ...options.payees.filter(({ name }) => !transferNames.has(name)).map(({ name }) => ({ value: name, label: name })),
    ];
  }, [accounts, draft.accountId, options.payees]);
  const categoryOptions = useMemo<RegisterOption[]>(() => [
    { value: "", label: "Needs category", keywords: "Uncategorized" },
    ...options.categoryGroups.flatMap((g) => g.categories.map((c) => ({ value: c.id, label: c.name, group: g.name }))),
  ], [options.categoryGroups]);
  const knownPayee = options.payees.find((p) => p.name === draft.payee);
  const splitSum = draft.splits.reduce((s, x) => s + (amountOf(x.outflow, x.inflow) ?? 0), 0);
  const total = amountOf(draft.outflow, draft.inflow) ?? 0;
  const rowCls = "bg-brand-soft/50";

  const accountField = (
    <RegisterCombobox
      field="account"
      label="Account"
      className={inputCls}
      value={draft.accountId}
      options={accounts.filter((a) => !a.closed || a.id === draft.accountId).map((a) => ({ value: a.id, label: a.name }))}
      onCommit={(accountId, row) => {
        set({ accountId });
        focusInput(row, "date");
      }}
    />
  );
  const dateField = (
    <input data-field="date" aria-label="Date" type="date" className={cn(inputCls, "tabular-nums")} value={draft.date} onChange={(e) => set({ date: e.target.value })} />
  );
  const payeeField = (
    <RegisterCombobox
      field="payee"
      label="Payee"
      className={cn(inputCls, "font-medium")}
      value={draft.payee}
      options={payeeOptions}
      onType={setPayee}
      onCommit={(payee, row) => {
        if (payee !== draft.payee) setPayee(payee);
        const onBudgetTransfer = accounts.some((a) => a.onBudget && payee === TRANSFER_PREFIX + a.name);
        if (onBudgetTransfer || !focusInput(row, "category")) focusInput(row, "memo");
      }}
    />
  );
  const categoryField = account?.onBudget ? (
    <CategoryPicker
      value={draft.categoryId}
      onChange={(categoryId) => {
        suggestedRef.current = null;
        set({ categoryId });
      }}
      options={draft.categoryId === "split" ? [{ value: "split", label: "Split transaction" }, ...categoryOptions] : categoryOptions}
      disabled={categoryDisabled}
    />
  ) : null;
  const memoField = (
    <input data-field="memo" aria-label="Memo" className={inputCls} value={draft.memo} onChange={(e) => set({ memo: e.target.value })} placeholder="Memo" />
  );
  const outflowField = (
    <MoneyInput className={cn(inputCls, "text-right tabular-nums")} inputMode="decimal" data-field="outflow" aria-label="Outflow" onBlur={() => !draft.id && requestSuggestion(draft.payee)} value={draft.outflow} onFocus={(e) => e.currentTarget.select()} onKeyDown={(e) => keepValueOnOperator(e, (v) => set({ outflow: v, inflow: "" }))} onChange={(e) => set({ outflow: e.target.value, inflow: "" })} placeholder="0.00" />
  );
  const inflowField = (
    <MoneyInput className={cn(inputCls, "text-right tabular-nums")} inputMode="decimal" data-field="inflow" aria-label="Inflow" onBlur={() => !draft.id && requestSuggestion(draft.payee)} value={draft.inflow} onFocus={(e) => e.currentTarget.select()} onKeyDown={(e) => keepValueOnOperator(e, (v) => set({ inflow: v, outflow: "" }))} onChange={(e) => set({ inflow: e.target.value, outflow: "" })} placeholder="0.00" />
  );
  const actions = (
    <>
        {draft.id && knownPayee && (
          <Link
            to="/b/$budgetId/rules"
            params={{ budgetId }}
            search={{ new: knownPayee.id }}
            className="flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 text-[12px] font-semibold text-ink-2 hover:bg-surface-3"
          >
            <ListFilter className="size-3.5" /> {stacked ? "Rule" : "Create rule…"}
          </Link>
        )}
        {onDelete && (
          <button type="button" onClick={onDelete} className="flex h-7 items-center gap-1 rounded-md px-2 text-[12px] font-semibold text-neg hover:bg-neg-soft">
            <Trash2 className="size-3.5" /> Delete
          </button>
        )}
        <button type="button" onClick={onCancel} className="h-7 rounded-md px-3 text-[12px] font-semibold text-ink-2 hover:bg-surface-3">
          Cancel
        </button>
        <button type="button" onClick={onSave} className="h-7 rounded-md bg-brand px-3 text-[12px] font-bold text-brand-ink hover:brightness-110">
          Save
        </button>
    </>
  );
  const footer = (
    <div className="flex items-center gap-2">
      {showCategory && !categoryDisabled && !transferTo && draft.categoryId !== "split" && (
        <button
          type="button"
          className="flex h-7 shrink-0 items-center gap-1 rounded-md border border-brand/30 px-2 text-[12px] font-semibold text-brand hover:bg-brand-soft"
          onClick={startSplit}
        >
          <Split aria-hidden="true" className="size-3.5" /> Split transaction
        </button>
      )}
      {suggestion && suggestion.payee === draft.payee.trim() && suggestion.alternatives.length > 0 && draft.categoryId !== "split" && !categoryDisabled && (
        <div className="flex min-w-0 items-center gap-1.5 text-[12px] text-ink-3">
          {suggestion.byRule ? <ListFilter className="size-3.5 shrink-0 text-brand" /> : <Sparkles className="size-3.5 shrink-0 text-brand" />}
          <span className="shrink-0">{suggestion.byRule ? "Rule" : "Usually"}</span>
          {suggestion.alternatives.map((a) => (
            <button
              key={a.id}
              type="button"
              onClick={() => set({ categoryId: a.id })}
              className={cn(
                "truncate rounded-md px-2 py-0.5 font-semibold ring-1 ring-line hover:bg-surface-3",
                draft.categoryId === a.id ? "bg-brand-soft text-brand-soft-ink ring-brand/40" : "text-ink-2",
              )}
            >
              {a.name}
            </button>
          ))}
        </div>
      )}
      {draft.categoryId === "split" && (
        <>
          <button
            type="button"
            className="flex h-7 items-center gap-1 rounded-md px-2 text-[12px] font-semibold text-brand hover:bg-brand-soft"
            onClick={() => set({ splits: [...draft.splits, { categoryId: "", memo: "", outflow: "", inflow: "" }] })}
          >
            <Plus className="size-3.5" /> Add split
          </button>
          <span className={cn("text-[12px] tabular-nums", splitSum === total ? "text-ink-3" : "font-semibold text-warn")}>
            {splitSum === total ? "Splits balance" : `${money(total - splitSum)} left to split`}
          </span>
        </>
      )}
      {!stacked && draft.bankText && (
        <span className="min-w-0 truncate text-[12px] text-ink-3" title={draft.bankText}>
          <span className="font-semibold">Bank:</span> {draft.bankText}
        </span>
      )}
      {!stacked && <div className="ml-auto flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );

  if (stacked) {
    const field = (label: string, control: React.ReactNode) => (
      <label className="block">
        <span className="mb-1 block text-[12px] font-semibold text-ink-3">{label}</span>
        {control}
      </label>
    );
    return (
      <div ref={(el) => { rowRef.current = el; }} data-draft-row className="space-y-4 px-5 pb-2 pt-4 [&_input]:h-11 [&_input]:rounded-lg [&_input]:px-3 [&_input]:text-[16px]" onKeyDown={onKey}>
        {showAccount && field("Account", accountField)}
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-3 [&_input]:w-full">
          {field("Date", dateField)}
          <div className="pb-2.5">
            <FlagPicker value={draft.flagColor} disabled={false} onChange={(c) => set({ flagColor: c })} />
          </div>
        </div>
        {field("Payee", payeeField)}
        {draft.bankText && (
          <p className="-mt-2 break-words text-[12px] text-ink-3">
            <span className="font-semibold">Bank:</span> {draft.bankText}
          </p>
        )}
        {showCategory && categoryField && draft.categoryId !== "split" && field("Category", categoryField)}
        <div className="grid grid-cols-2 gap-3">
          {field("Outflow", outflowField)}
          {field("Inflow", inflowField)}
        </div>
        {field("Memo", memoField)}
        {draft.categoryId === "split" &&
          draft.splits.map((sp, i) => {
            const setSplit = (patch: Partial<Draft["splits"][number]>) =>
              set({ splits: draft.splits.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
            return (
              <div key={i} className="space-y-2 rounded-xl border border-line p-3">
                <div className="flex items-center justify-between text-[12px] font-semibold text-ink-3">
                  Split {i + 1}
                  <button
                    type="button"
                    className="rounded-md px-1.5 py-0.5 font-medium hover:bg-neg-soft hover:text-neg"
                    onClick={() => set({ splits: draft.splits.filter((_, j) => j !== i) })}
                  >
                    Remove
                  </button>
                </div>
                {showCategory && <CategoryPicker value={sp.categoryId} onChange={(categoryId) => setSplit({ categoryId })} options={categoryOptions} />}
                <input aria-label="Split memo" className={inputCls} value={sp.memo} onChange={(e) => setSplit({ memo: e.target.value })} placeholder="Memo" />
                <div className="grid grid-cols-2 gap-2">
                  <MoneyInput aria-label="Split outflow" className={cn(inputCls, "text-right tabular-nums")} inputMode="decimal" value={sp.outflow} onFocus={(e) => e.currentTarget.select()} onKeyDown={(e) => keepValueOnOperator(e, (v) => setSplit({ outflow: v, inflow: "" }))} onChange={(e) => setSplit({ outflow: e.target.value, inflow: "" })} placeholder="Outflow" />
                  <MoneyInput aria-label="Split inflow" className={cn(inputCls, "text-right tabular-nums")} inputMode="decimal" value={sp.inflow} onFocus={(e) => e.currentTarget.select()} onKeyDown={(e) => keepValueOnOperator(e, (v) => setSplit({ inflow: v, outflow: "" }))} onChange={(e) => setSplit({ inflow: e.target.value, outflow: "" })} placeholder="Inflow" />
                </div>
              </div>
            );
          })}
        <div className="[&>div]:flex-wrap [&>div]:gap-y-2 empty:hidden">{footer}</div>
        {/* Actions stay on screen while the fields scroll. */}
        <div className="sticky bottom-0 -mx-5 flex items-center gap-2 border-t border-line bg-surface px-5 py-3 [&>button]:h-10 [&>button]:rounded-full [&>button]:px-4 [&>button]:text-[14px] [&>a]:h-10 [&>a]:text-[13px] [&>button:last-child]:ml-auto [&>button:last-child]:px-6">
          {actions}
        </div>
      </div>
    );
  }

  return (
    <>
      <tr ref={(el) => { rowRef.current = el; }} data-draft-row className={cn(rowCls, "h-10 border-b border-transparent")} onKeyDown={onKey}>
        <td className="pl-6" />
        <td>
          <FlagPicker value={draft.flagColor} disabled={false} onChange={(c) => set({ flagColor: c })} />
        </td>
        {showAccount && (
          <td className="pr-2">
            {accountField}
          </td>
        )}
        <td className="pr-2">
          {dateField}
        </td>
        <td className="pr-2">
          {payeeField}
        </td>
        {showCategory && (
          <td className="pr-2">
            {categoryField}
          </td>
        )}
        <td className="pr-2">
          {memoField}
        </td>
        <td className="pr-2">
          {outflowField}
        </td>
        <td className="pr-2">
          {inflowField}
        </td>
        <td colSpan={showAccount ? 1 : 2} />
      </tr>
      {draft.categoryId === "split" &&
        draft.splits.map((s, i) => {
          const setSplit = (patch: Partial<Draft["splits"][number]>) =>
            set({ splits: draft.splits.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
          return (
            <tr key={i} className={cn(rowCls, "h-10")} onKeyDown={onKey}>
              <td />
              <td />
              {showAccount && <td />}
              <td />
              <td className="pr-2 text-right">
                <button
                  type="button"
                  className="rounded-md px-1.5 py-0.5 text-[12px] font-medium text-ink-3 hover:bg-neg-soft hover:text-neg"
                  onClick={() => set({ splits: draft.splits.filter((_, j) => j !== i) })}
                >
                  Remove
                </button>
              </td>
              {showCategory && (
                <td className="pr-2">
                  <CategoryPicker value={s.categoryId} onChange={(categoryId) => setSplit({ categoryId })} options={categoryOptions} />
                </td>
              )}
              <td className="pr-2">
                <input data-field="memo" aria-label="Split memo" className={inputCls} value={s.memo} onChange={(e) => setSplit({ memo: e.target.value })} placeholder="Memo" />
              </td>
              <td className="pr-2">
                <MoneyInput className={cn(inputCls, "text-right tabular-nums")} inputMode="decimal" value={s.outflow} onFocus={(e) => e.currentTarget.select()} onKeyDown={(e) => keepValueOnOperator(e, (v) => setSplit({ outflow: v, inflow: "" }))} onChange={(e) => setSplit({ outflow: e.target.value, inflow: "" })} />
              </td>
              <td className="pr-2">
                <MoneyInput className={cn(inputCls, "text-right tabular-nums")} inputMode="decimal" value={s.inflow} onFocus={(e) => e.currentTarget.select()} onKeyDown={(e) => keepValueOnOperator(e, (v) => setSplit({ inflow: v, outflow: "" }))} onChange={(e) => setSplit({ inflow: e.target.value, outflow: "" })} />
              </td>
              <td colSpan={showAccount ? 1 : 2} />
            </tr>
          );
        })}
      <tr className={cn(rowCls, "border-b border-line")}>
        <td colSpan={cols} className="py-2 pl-6 pr-6">
          {footer}
        </td>
      </tr>
    </>
  );
}
