import { useState } from "react";
import { useRouter } from "@tanstack/react-router";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { reconcileAccountAction } from "@/entities/budget/actions";
import { money as formatMoney, parseMoney, todayISO } from "@/lib/money";
import { MoneyInput, MoneyText, useMoney } from "@/components/budget/demo-mode";

const LIABILITY = ["CREDIT_CARD", "LINE_OF_CREDIT", "MORTGAGE", "AUTO_LOAN", "STUDENT_LOAN", "PERSONAL_LOAN", "OTHER_LOAN", "OTHER_LIABILITY"];

/**
 * YNAB-style reconcile: "Is your cleared balance $X?" Yes locks every cleared transaction. No asks
 * for the bank's balance and adds an adjustment for the difference first.
 */
export function ReconcileDialog({
  account,
  open,
  onOpenChange,
}: {
  account: { id: string; name: string; type: string; cleared: number; uncleared: number; lastReconciledAt: string | null };
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const money = useMoney();
  const router = useRouter();
  const [step, setStep] = useState<"ask" | "enter">("ask");
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const liability = LIABILITY.includes(account.type);

  const close = (o: boolean) => {
    if (!o) {
      setStep("ask");
      setInput("");
    }
    onOpenChange(o);
  };

  const entered = parseMoney(input);
  // People type what they owe on a card as a positive number.
  const bankBalance = entered === null ? null : liability ? -Math.abs(entered) : entered;
  const difference = bankBalance === null ? null : bankBalance - account.cleared;

  const reconcile = async (balance: number) => {
    setBusy(true);
    try {
      const r = await reconcileAccountAction({ data: { accountId: account.id, balance, date: todayISO() } });
      toast.success(
        r.adjustment
          ? <MoneyText>{`Reconciled ${account.name} with a ${formatMoney(r.adjustment)} adjustment`}</MoneyText>
          : `Reconciled ${account.name} (${r.reconciled} transaction${r.reconciled === 1 ? "" : "s"} locked)`,
      );
      close(false);
      await router.invalidate();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Reconcile failed");
    } finally {
      setBusy(false);
    }
  };

  const btn = "h-9 rounded-lg px-4 text-[13px] font-bold";
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Reconcile {account.name}</DialogTitle>
        </DialogHeader>
        {step === "ask" ? (
          <div className="space-y-5">
            <p className="text-[15px]">
              Is your {liability ? "cleared balance owed" : "cleared balance"}{" "}
              <b className="tabular-nums">{money(liability ? -account.cleared : account.cleared)}</b>?
            </p>
            <p className="text-[12px] text-ink-3">
              Compare with the balance your bank shows, ignoring pending transactions.
              {account.lastReconciledAt && ` Last reconciled ${new Date(account.lastReconciledAt).toLocaleDateString()}.`}
            </p>
            <div className="flex justify-end gap-2">
              <button onClick={() => setStep("enter")} className={`${btn} text-ink-2 ring-1 ring-line hover:bg-surface-3`}>
                No
              </button>
              <button
                onClick={() => reconcile(account.cleared)}
                disabled={busy}
                className={`${btn} bg-brand text-brand-ink hover:brightness-110 disabled:opacity-50`}
              >
                Yes, reconcile
              </button>
            </div>
          </div>
        ) : (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (bankBalance !== null) void reconcile(bankBalance);
            }}
          >
            <label className="block space-y-1">
              <span className="text-[13px] font-semibold">{liability ? "Balance owed according to your bank" : "Balance according to your bank"}</span>
              <MoneyInput
                autoFocus
                inputMode="decimal"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="0.00"
                className="h-10 w-full rounded-lg border border-line bg-surface px-3 text-right text-[15px] tabular-nums outline-none focus:border-brand"
              />
            </label>
            {difference !== null && input && (
              <p className="text-[13px] text-ink-2">
                {difference === 0 ? (
                  "That matches your cleared balance."
                ) : (
                  <>
                    Difference <b className="tabular-nums">{money(difference)}</b>. Check for missing or uncleared transactions
                    first; otherwise a <i>Reconciliation Balance Adjustment</i> for this amount is added
                    {liability ? "" : " to Ready to Assign"}.
                    {account.uncleared !== 0 && (
                      <span className="mt-2 block rounded-md bg-neg-soft px-2 py-1.5 text-neg-soft-ink">
                        {difference === account.uncleared ? (
                          <>
                            The difference equals your uncleared transactions ({money(account.uncleared)}). The bank probably
                            already has them: mark them cleared instead of adjusting.
                          </>
                        ) : (
                          <>
                            You have {money(account.uncleared)} in uncleared transactions. If any of them already posted at the
                            bank, mark them cleared first, or the adjustment counts them twice.
                          </>
                        )}
                      </span>
                    )}
                  </>
                )}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setStep("ask")} className={`${btn} text-ink-2 hover:bg-surface-3`}>
                Back
              </button>
              <button
                type="submit"
                disabled={busy || bankBalance === null || !input}
                className={`${btn} bg-brand text-brand-ink hover:brightness-110 disabled:opacity-50`}
              >
                {difference ? "Adjust and reconcile" : "Reconcile"}
              </button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
