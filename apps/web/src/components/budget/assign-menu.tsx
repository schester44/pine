import { useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, Clock, Zap } from "lucide-react";
import { planUnderfunded } from "@pine/budget";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { RegisterCombobox } from "@/components/budget/register-combobox";
import { MoneyInput, useMoney } from "@/components/budget/demo-mode";
import { centsToInput, parseMoney } from "@/lib/money";
import { keepValueOnOperator } from "@/lib/money-input";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

/** A category the Assign menu can put money into. `needed` is what its target still needs this month. */
export type AssignTarget = { id: string; name: string; group: string; needed: number };

/**
 * The Assign button on the Ready to Assign card. Manually: an amount and a category.
 * Auto: "Underfunded" opens a preview, then funds targets in budget order until the money runs out.
 */
export function AssignMenu({
  readyToAssign,
  categories,
  onManual,
  onAuto,
}: {
  readyToAssign: number;
  categories: AssignTarget[];
  onManual: (categoryId: string, amount: number) => Promise<unknown> | unknown;
  onAuto: (items: Array<{ categoryId: string; amount: number }>) => Promise<unknown> | unknown;
}) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"manual" | "auto">("manual");
  const [preview, setPreview] = useState(false);

  return (
    <>
      <Popover
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (o) setTab("manual");
        }}
      >
        <PopoverTrigger className="flex h-9 items-center gap-1.5 rounded-full bg-brand pl-4 pr-3 text-[14px] font-semibold text-brand-ink transition-[filter] hover:brightness-110 data-[state=open]:brightness-95">
          Assign
          <ChevronDown className="size-4 transition-transform [[data-state=open]>&]:rotate-180" />
        </PopoverTrigger>
        <PopoverContent align="end" sideOffset={10} className="w-[22rem] max-w-[calc(100vw-1rem)]">
          <div className="p-2">
            <div className="grid grid-cols-2 rounded-full bg-surface-2 p-1">
              {(["manual", "auto"] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => setTab(t)}
                  className={cn(
                    "flex h-8 items-center justify-center gap-1.5 rounded-full text-[13px] font-semibold transition-colors",
                    tab === t ? "bg-surface text-ink shadow-sm" : "text-ink-3 hover:text-ink",
                  )}
                >
                  {t === "auto" && <Zap className="size-3.5" />}
                  {t === "manual" ? "Manually" : "Auto"}
                </button>
              ))}
            </div>
          </div>
          {tab === "manual" ? (
            <ManualForm
              readyToAssign={readyToAssign}
              categories={categories}
              onCancel={() => setOpen(false)}
              onAssign={async (id, amount) => {
                setOpen(false);
                await onManual(id, amount);
              }}
            />
          ) : (
            <AutoOptions
              categories={categories}
              onPick={() => {
                setOpen(false);
                setPreview(true);
              }}
            />
          )}
        </PopoverContent>
      </Popover>

      <UnderfundedPreview
        open={preview}
        onOpenChange={setPreview}
        readyToAssign={readyToAssign}
        categories={categories}
        onConfirm={async (items) => {
          setPreview(false);
          await onAuto(items);
        }}
      />
    </>
  );
}

function ManualForm({
  readyToAssign,
  categories,
  onCancel,
  onAssign,
}: {
  readyToAssign: number;
  categories: AssignTarget[];
  onCancel: () => void;
  onAssign: (categoryId: string, amount: number) => void;
}) {
  const [amount, setAmount] = useState(() => (readyToAssign > 0 ? centsToInput(readyToAssign) : ""));
  const [categoryId, setCategoryId] = useState("");
  const cents = parseMoney(amount);
  const valid = cents !== null && cents > 0 && !!categoryId;

  const submit = () => {
    if (cents === null || cents <= 0) return toast.error("Enter an amount above zero, like 120 or 100+20.");
    if (!categoryId) return toast.error("Pick a category.");
    onAssign(categoryId, cents);
  };

  return (
    <form
      className="space-y-4 px-4 pb-4 pt-2"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <label className="block">
        <span className="text-[13px] font-medium text-ink-2">Assign</span>
        <MoneyInput
          autoFocus
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          onKeyDown={(e) => keepValueOnOperator(e, setAmount)}
          className="mt-1.5 h-10 w-full rounded-xl bg-surface px-3.5 text-[15px] tabular-nums outline-none ring-1 ring-line focus:ring-2 focus:ring-brand"
        />
      </label>
      <div>
        <span className="text-[13px] font-medium text-ink-2">To</span>
        <div className="mt-1.5">
          <RegisterCombobox
            field="category"
            label="Choose a category"
            value={categoryId}
            options={categories.map((c) => ({ value: c.id, label: c.name, group: c.group }))}
            onCommit={(v) => setCategoryId(v)}
            className="h-10 w-full rounded-xl bg-surface px-3.5 text-[14px] outline-none ring-1 ring-line placeholder:text-ink-3 focus:ring-2 focus:ring-brand"
          />
        </div>
      </div>
      <div className="flex justify-end gap-2 pt-1">
        <button type="button" onClick={onCancel} className="h-9 rounded-full px-4 text-[13px] font-semibold text-ink-2 hover:bg-surface-3">
          Cancel
        </button>
        <button
          type="submit"
          disabled={!valid}
          className="h-9 rounded-full bg-brand px-5 text-[13px] font-semibold text-brand-ink transition-[filter] hover:brightness-110 disabled:opacity-50"
        >
          Assign
        </button>
      </div>
    </form>
  );
}

function AutoOptions({ categories, onPick }: { categories: AssignTarget[]; onPick: () => void }) {
  const money = useMoney();
  const needed = categories.reduce((s, c) => s + Math.max(0, c.needed), 0);
  return (
    <div className="px-2 pb-2">
      <button
        onClick={onPick}
        disabled={needed === 0}
        className="flex h-11 w-full items-center justify-between rounded-xl bg-surface-2 px-4 text-[14px] font-semibold transition-colors hover:bg-surface-3 disabled:cursor-default disabled:opacity-60 disabled:hover:bg-surface-2"
      >
        <span>Underfunded</span>
        <span className="tabular-nums text-ink-2">{money(needed)}</span>
      </button>
      <p className="px-2 pb-1 pt-2.5 text-[12px] text-ink-3">
        {needed === 0 ? "Every target is funded this month." : "Funds what targets still need this month, top to bottom."}
      </p>
    </div>
  );
}

function UnderfundedPreview({
  open,
  onOpenChange,
  readyToAssign,
  categories,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  readyToAssign: number;
  categories: AssignTarget[];
  onConfirm: (items: Array<{ categoryId: string; amount: number }>) => void;
}) {
  const money = useMoney();
  const byId = new Map(categories.map((c) => [c.id, c]));
  const plan = planUnderfunded(categories, readyToAssign);
  const full = plan.funded.filter((f) => f.full);
  const partial = plan.funded.filter((f) => !f.full);
  const plural = (n: number) => `${n} ${n === 1 ? "category" : "categories"}`;

  const Row = ({ id, amount, note }: { id: string; amount: number | null; note?: string }) => {
    const c = byId.get(id)!;
    return (
      <div className="flex items-center gap-4 px-2 py-2.5">
        <div className="min-w-0 flex-1">
          <div className="text-[12px] font-medium text-ink-3">{c.group}</div>
          <div className="truncate text-[14px] font-medium">{c.name}</div>
        </div>
        <div className="text-right">
          <div className={cn("text-[14px] font-semibold tabular-nums", amount === null && "text-ink-3")}>
            {amount === null ? money(0) : `+${money(amount)}`}
          </div>
          {note && <div className="text-[11px] text-ink-3">{note}</div>}
        </div>
      </div>
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-0 p-0 sm:max-w-lg" showCloseButton>
        <div className="px-6 pb-4 pt-6">
          <DialogTitle className="text-[20px] font-semibold tracking-tight">Auto-assign: Underfunded</DialogTitle>
          <p className="mt-1 text-[13px] text-ink-3">
            {readyToAssign > 0
              ? `${money(plan.total)} of ${money(readyToAssign)} Ready to Assign goes to ${plural(plan.funded.length)}.`
              : "There's no money in Ready to Assign."}
          </p>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-2">
          {readyToAssign <= 0 && (
            <Banner tone="neg" icon={<AlertTriangle className="size-5" />}>
              Assign income first, or take money back from categories with more than they need.
            </Banner>
          )}

          {(partial.length > 0 || plan.unfunded.length > 0) && (
            <section>
              <Banner tone="warn" icon={<Clock className="size-5" />}>
                There isn't enough to fund every target.{" "}
                {partial.length > 0 && <b className="font-semibold">{plural(partial.length)} partly funded. </b>}
                {plan.unfunded.length > 0 && <b className="font-semibold">{plural(plan.unfunded.length)} left as is.</b>}
              </Banner>
              <div className="divide-y divide-line px-2">
                {partial.map((f) => (
                  <Row key={f.id} id={f.id} amount={f.amount} note={`of ${money(f.needed)} needed`} />
                ))}
                {plan.unfunded.map((c) => (
                  <Row key={c.id} id={c.id} amount={null} note={`${money(c.needed)} needed`} />
                ))}
              </div>
            </section>
          )}

          {full.length > 0 && (
            <section>
              <Banner tone="pos" icon={<CheckCircle2 className="size-5" />}>
                <b className="font-semibold">{plural(full.length)}</b> will be fully funded.
              </Banner>
              <div className="divide-y divide-line px-2">
                {full.map((f) => (
                  <Row key={f.id} id={f.id} amount={f.amount} />
                ))}
              </div>
            </section>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-line px-6 py-4">
          <button onClick={() => onOpenChange(false)} className="h-10 rounded-full px-5 text-[14px] font-semibold text-ink-2 hover:bg-surface-3">
            Cancel
          </button>
          <button
            disabled={plan.funded.length === 0}
            onClick={() => onConfirm(plan.funded.map((f) => ({ categoryId: f.id, amount: f.amount })))}
            className="h-10 rounded-full bg-brand px-5 text-[14px] font-semibold text-brand-ink transition-[filter] hover:brightness-110 disabled:opacity-50"
          >
            Assign {money(plan.total)}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Banner({ tone, icon, children }: { tone: "pos" | "warn" | "neg"; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div
      className={cn(
        "flex items-start gap-3 rounded-2xl px-4 py-3 text-[13px] leading-relaxed",
        tone === "pos" && "bg-brand-soft text-brand-soft-ink",
        tone === "warn" && "bg-warn/15 text-ink",
        tone === "neg" && "bg-neg-soft text-neg-soft-ink",
      )}
    >
      <span className={cn("mt-px shrink-0", tone === "warn" && "text-warn")}>{icon}</span>
      <div>{children}</div>
    </div>
  );
}
