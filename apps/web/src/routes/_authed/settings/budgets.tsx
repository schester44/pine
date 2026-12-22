import { createFileRoute, getRouteApi, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { Trash2, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DataPanel, DataPanelHeader } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { deleteBudgetAction } from "@/entities/budget/actions";
import { formatDate } from "@/lib/formatting";
import { title } from "@/lib/meta";

const authedRoute = getRouteApi("/_authed");

export const Route = createFileRoute("/_authed/settings/budgets")({
  component: BudgetsPage,
  head: () => ({ meta: [{ title: title("Budgets") }] }),
});

type Target = { id: string; name: string };

function BudgetsPage() {
  const { budgets } = authedRoute.useLoaderData();
  const [target, setTarget] = useState<Target | null>(null);

  return (
    <>
      <DataPanel className="overflow-hidden">
        <DataPanelHeader title="Budgets" icon={<Wallet />} />
        <div className="grid grid-cols-[minmax(0,1fr)_10rem_8rem_2.5rem] items-center gap-x-4 border-b border-line bg-surface-2 px-4 py-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-3 max-md:hidden">
          <span>Budget</span>
          <span>Owner</span>
          <span>Created</span>
          <span />
        </div>
        {budgets.length === 0 ? (
          <p className="px-4 py-8 text-center text-[13px] text-ink-3">No budgets yet.</p>
        ) : (
          <ul className="divide-y divide-line">
            {budgets.map((b) => (
              <li
                key={b.id}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 px-4 py-3 md:grid-cols-[minmax(0,1fr)_10rem_8rem_2.5rem]"
              >
                <Link
                  to="/b/$budgetId/overview"
                  params={{ budgetId: b.id }}
                  className="truncate text-[14px] font-semibold hover:text-brand-strong hover:underline"
                >
                  {b.name}
                </Link>
                <span className="truncate text-[13px] text-ink-2 max-md:hidden">
                  {b.isMine ? "You" : b.owner.name}
                </span>
                <span className="text-[13px] text-ink-3 max-md:hidden">{formatDate(b.createdAt)}</span>
                <div className="flex justify-end">
                  {b.isMine && (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="rounded-full text-ink-3 hover:bg-neg/10 hover:text-neg"
                      title="Delete budget"
                      onClick={() => setTarget({ id: b.id, name: b.name })}
                    >
                      <span className="sr-only">Delete {b.name}</span>
                      <Trash2 className="size-4" />
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </DataPanel>
      <p className="text-[13px] text-ink-3">Only a budget's owner can delete it.</p>

      <DeleteBudgetDialog target={target} onClose={() => setTarget(null)} />
    </>
  );
}

function DeleteBudgetDialog({ target, onClose }: { target: Target | null; onClose: () => void }) {
  const router = useRouter();
  const navigate = useNavigate();
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const matches = !!target && confirm.trim() === target.name;

  const close = () => {
    setConfirm("");
    onClose();
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!target || !matches) return;
    setBusy(true);
    try {
      await deleteBudgetAction({ data: { budgetId: target.id } });
      toast.success(`Deleted ${target.name}`);
      close();
      await router.invalidate();
      // The rail may still point at the deleted budget; the dashboard picks another one.
      if (router.state.location.pathname.includes(target.id)) await navigate({ to: "/dashboard" });
    } catch (error) {
      toast.error(`Couldn't delete the budget. ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={!!target} onOpenChange={(open) => !open && close()}>
      <DialogContent>
        <form onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>Delete budget</DialogTitle>
            <DialogDescription>
              <span className="font-semibold text-foreground">{target?.name}</span> and its accounts, transactions,
              categories and bank connections will be removed from Pine. Scheduled bank sync stops for it.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2 py-4">
            <Label htmlFor="delete-budget-confirm">
              Type <span className="font-semibold">{target?.name}</span> to confirm
            </Label>
            <Input
              id="delete-budget-confirm"
              placeholder={target?.name}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              autoComplete="off"
              autoFocus
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" variant="destructive" disabled={!matches || busy}>
              {busy ? "Deleting…" : "Delete budget"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
