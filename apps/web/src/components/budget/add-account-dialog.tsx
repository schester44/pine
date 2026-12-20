import { useState } from "react";
import { useRouter } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createAccountAction } from "@/entities/budget/actions";
import { ACCOUNT_TYPE_LABELS, BUDGET_ACCOUNT_TYPES, parseMoney, todayISO } from "@/lib/money";
import { MoneyInput } from "@/components/budget/demo-mode";

type AccountType = Parameters<typeof createAccountAction>[0]["data"]["type"];
const LIABILITY = ["CREDIT_CARD", "LINE_OF_CREDIT", "MORTGAGE", "AUTO_LOAN", "STUDENT_LOAN", "PERSONAL_LOAN", "OTHER_LOAN", "OTHER_LIABILITY"];

export function AddAccountDialog({
  budgetId,
  open,
  onOpenChange,
}: {
  budgetId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [type, setType] = useState<AccountType>("CHECKING");
  const [balance, setBalance] = useState("");
  const [date, setDate] = useState(todayISO());
  const [saving, setSaving] = useState(false);

  const onBudget = BUDGET_ACCOUNT_TYPES.includes(type);
  const isLiability = LIABILITY.includes(type);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseMoney(balance);
    if (parsed === null) return toast.error("Invalid balance");
    setSaving(true);
    try {
      // Users type what they owe as a positive number; store liabilities as negative.
      const cents = isLiability ? -Math.abs(parsed) : parsed;
      const { id } = await createAccountAction({
        data: { budgetId, name, type, onBudget, balance: cents, date },
      });
      onOpenChange(false);
      setName("");
      setBalance("");
      await router.invalidate();
      router.navigate({ to: "/b/$budgetId/accounts/$accountId", params: { budgetId, accountId: id } });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to add account");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Add account</DialogTitle>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="acct-name">Name</Label>
            <Input id="acct-name" value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
          </div>
          <div className="space-y-1">
            <Label htmlFor="acct-type">Type</Label>
            <select
              id="acct-type"
              className="h-9 w-full rounded-md border bg-transparent px-2 text-sm"
              value={type}
              onChange={(e) => setType(e.target.value as AccountType)}
            >
              {Object.entries(ACCOUNT_TYPE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                  {BUDGET_ACCOUNT_TYPES.includes(value) ? "" : " (tracking)"}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="acct-balance">{isLiability ? "Amount owed" : "Current balance"}</Label>
              <MoneyInput as={Input} id="acct-balance" value={balance} onChange={(e) => setBalance(e.target.value)} placeholder="0.00" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="acct-date">As of</Label>
              <Input id="acct-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            {onBudget
              ? "Budget account: its money is assigned to categories."
              : "Tracking account: counts toward net worth only. Payments to it from a budget account need a category."}
          </p>
          <DialogFooter>
            <Button type="submit" disabled={saving || !name}>
              Add account
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
