import { createFileRoute, getRouteApi, useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, ExternalLink, Landmark, RefreshCw, Trash2 } from "lucide-react";
import {
  connectSimplefinAction,
  getBankSyncStatusAction,
  listBankConnectionsAction,
  removeBankConnectionAction,
  syncBankConnectionAction,
  updateBankLinkAction,
} from "@/entities/bank-sync/actions";
import { useMoney } from "@/components/budget/demo-mode";
import { cn } from "@/lib/utils";

const budgetRoute = getRouteApi("/_authed/b/$budgetId");

export const Route = createFileRoute("/_authed/b/$budgetId/bank-sync")({
  loader: ({ params }) => listBankConnectionsAction({ data: { budgetId: params.budgetId } }),
  component: BankSyncPage,
});

type Connection = Awaited<ReturnType<typeof listBankConnectionsAction>>[number];
type Link = Connection["accounts"][number];

const inputCls =
  "h-8 rounded-md border border-line bg-surface px-2 text-[13px] outline-none focus:border-brand focus:ring-[3px] focus:ring-brand/20 disabled:opacity-60";

const err = (e: unknown) => toast.error(e instanceof Error ? e.message : "Failed");

function ago(iso: string | null) {
  if (!iso) return "never";
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

function BankSyncPage() {
  const connections = Route.useLoaderData();
  const { budgetId } = Route.useParams();
  const { budget, accounts } = budgetRoute.useLoaderData();
  const canEdit = budget?.isMine ?? false;
  const router = useRouter();
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const reload = () => router.invalidate();

  const connect = async () => {
    setBusy(true);
    try {
      const r = await connectSimplefinAction({ data: { budgetId, token: token.trim() } });
      if (r.warning) toast.warning(r.warning);
      else toast.success(`Connected: ${r.accounts} bank account${r.accounts === 1 ? "" : "s"} found`);
      setToken("");
      await reload();
    } catch (e) {
      err(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="border-b border-line px-6 py-5">
        <h1 className="page-title">Bank Sync</h1>
        <p className="page-subtitle mt-1 max-w-3xl">
          Pulls transactions from your banks through SimpleFIN every few hours. New transactions arrive unapproved, with your rules,
          payee renames and learned categories applied, and never duplicate what's already here. Investment and loan accounts can
          follow the bank's balance instead.
        </p>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-5xl space-y-6 p-6">
          {connections.map((c) => (
            <ConnectionCard key={c.id} connection={c} accounts={accounts} canEdit={canEdit} onChanged={reload} />
          ))}

          {canEdit && (
            <section className="rounded-2xl bg-surface ring-1 ring-line">
              <div className="border-b border-line px-5 py-3.5">
                <h2 className="text-[15px] font-bold">{connections.length ? "Add another SimpleFIN connection" : "Connect SimpleFIN"}</h2>
              </div>
              <div className="space-y-3 px-5 py-4 text-[13px]">
                <ol className="list-decimal space-y-1 pl-5 text-ink-2">
                  <li>
                    Sign in at{" "}
                    <a
                      href="https://bridge.simplefin.org/simplefin/create"
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-0.5 font-semibold text-brand hover:underline"
                    >
                      SimpleFIN Bridge <ExternalLink className="size-3" />
                    </a>{" "}
                    and connect your banks there (Chase, PNC, Fidelity…).
                  </li>
                  <li>Create a setup token for a new app and paste it below. Each token works once.</li>
                  <li>Link each bank account to a Pine account, then Sync now.</li>
                </ol>
                <div className="flex gap-2">
                  <input
                    className={cn(inputCls, "h-9 flex-1 font-mono text-[12px]")}
                    placeholder="Paste SimpleFIN setup token"
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && token.trim() && connect()}
                  />
                  <button
                    onClick={connect}
                    disabled={busy || !token.trim()}
                    className="h-9 rounded-lg bg-brand px-4 text-[13px] font-bold text-brand-ink hover:brightness-110 disabled:opacity-50"
                  >
                    {busy ? "Connecting…" : "Connect"}
                  </button>
                </div>
                <p className="text-[12px] text-ink-3">
                  The token is exchanged for a read-only access key, stored encrypted. Pine can never move money.
                </p>
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

function ConnectionCard({
  connection: c,
  accounts,
  canEdit,
  onChanged,
}: {
  connection: Connection;
  accounts: Array<{ id: string; name: string; type: string; onBudget: boolean; closed: boolean }>;
  canEdit: boolean;
  onChanged: () => Promise<void>;
}) {
  const [syncing, setSyncing] = useState(false);
  const poll = useRef<AbortController | null>(null);
  useEffect(() => () => poll.current?.abort(), []);
  const linkedIds = new Set(c.accounts.map((l) => l.accountId).filter(Boolean));
  const linkedCount = c.accounts.filter((l) => l.accountId).length;

  const sync = async () => {
    const controller = new AbortController();
    poll.current = controller;
    setSyncing(true);
    try {
      const { jobId } = await syncBankConnectionAction({ data: { id: c.id } });
      if (controller.signal.aborted) return;
      if (!jobId) {
        toast.info("A sync is already queued or running");
        return;
      }
      for (let attempt = 0; attempt < 60 && !controller.signal.aborted; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, attempt < 5 ? 1_000 : 5_000));
        if (controller.signal.aborted) return;
        const job = await getBankSyncStatusAction({ data: { id: c.id, jobId } });
        if (controller.signal.aborted) return;
        if (job.state === "failed") {
          toast.error("Bank sync failed. Check this connection for details.");
          return;
        }
        if (job.state !== "completed") continue;
        const r = job.result;
        const parts = [
          r.imported && `${r.imported} new`,
          r.matched && `${r.matched} matched to existing`,
          r.adjusted && `${r.adjusted} balance update${r.adjusted === 1 ? "" : "s"}`,
        ].filter(Boolean);
        if (parts.length || !r.errors.length) toast.success(parts.length ? `Synced: ${parts.join(", ")}` : "Synced: nothing new");
        if (r.errors.length) toast.warning(r.errors.join("\n"));
        return;
      }
      if (!controller.signal.aborted) toast.info("Sync is still queued or running. Check back shortly.");
    } catch (e) {
      if (!controller.signal.aborted) err(e);
    } finally {
      if (!controller.signal.aborted) {
        poll.current = null;
        setSyncing(false);
        await onChanged();
      }
    }
  };

  return (
    <section className="rounded-2xl bg-surface ring-1 ring-line">
      <div className="flex items-center gap-3 border-b border-line px-5 py-3.5">
        <Landmark className="size-5 text-ink-3" />
        <div>
          <h2 className="text-[15px] font-bold">SimpleFIN</h2>
          <div className="text-[12px] text-ink-3">
            {c.accounts.length} bank account{c.accounts.length === 1 ? "" : "s"}, {linkedCount} linked · last synced {ago(c.lastSyncedAt)}
          </div>
        </div>
        {canEdit && (
          <div className="ml-auto flex items-center gap-2">
            <button
              onClick={sync}
              disabled={syncing}
              title={linkedCount === 0 ? "Fetch the bank's account list again" : undefined}
              className="flex h-8 items-center gap-1.5 rounded-lg bg-brand px-3 text-[13px] font-bold text-brand-ink hover:brightness-110 disabled:opacity-50"
            >
              <RefreshCw className={cn("size-3.5", syncing && "animate-spin")} /> {syncing ? "Syncing…" : linkedCount === 0 ? "Refresh accounts" : "Sync now"}
            </button>
            <button
              onClick={async () => {
                if (!confirm("Remove this connection? Synced transactions stay. Also disable the token in SimpleFIN Bridge.")) return;
                try {
                  await removeBankConnectionAction({ data: { id: c.id } });
                  await onChanged();
                } catch (e) {
                  err(e);
                }
              }}
              aria-label="Remove connection"
              className="flex size-8 items-center justify-center rounded-lg text-ink-3 hover:bg-neg-soft hover:text-neg"
            >
              <Trash2 className="size-4" />
            </button>
          </div>
        )}
      </div>
      {c.errors.length > 0 && (
        <div className="flex gap-2 border-b border-line bg-neg-soft/40 px-5 py-2.5 text-[13px]">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-neg" />
          <ul className="space-y-0.5">
            {c.errors.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="divide-y divide-line">
        {c.accounts.map((l) => (
          <LinkRow key={l.id} link={l} accounts={accounts} taken={linkedIds} canEdit={canEdit} onChanged={onChanged} />
        ))}
      </div>
    </section>
  );
}

function LinkRow({
  link: l,
  accounts,
  taken,
  canEdit,
  onChanged,
}: {
  link: Link;
  accounts: Array<{ id: string; name: string; type: string; onBudget: boolean; closed: boolean }>;
  taken: Set<string | null>;
  canEdit: boolean;
  onChanged: () => Promise<void>;
}) {
  const money = useMoney();
  const account = accounts.find((a) => a.id === l.accountId);
  const update = async (data: Omit<Parameters<typeof updateBankLinkAction>[0]["data"], "id">) => {
    try {
      await updateBankLinkAction({ data: { id: l.id, ...data } });
      await onChanged();
    } catch (e) {
      err(e);
    }
  };
  const open = accounts.filter((a) => !a.closed);
  const budgetAccounts = open.filter((a) => a.onBudget);
  const tracking = open.filter((a) => !a.onBudget);
  const [showRecent, setShowRecent] = useState(false);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-4 px-5 py-3.5 text-[13px]">
      <div className="min-w-0">
        <div className="truncate font-semibold">{l.name}</div>
        <div className="truncate text-[12px] text-ink-2">
          {l.institution ?? "Bank"} · {l.bankBalance !== null ? money(l.bankBalance) : "—"}
          {l.currency !== "USD" && ` ${l.currency}`}
        </div>
        {l.recent.length > 0 && (
          <button onClick={() => setShowRecent((v) => !v)} className="mt-1 text-[12px] font-medium text-ink-3 hover:text-ink">
            {showRecent ? "Hide" : "Show"} recent transactions
          </button>
        )}
        {showRecent && (
          <div className="mt-1 space-y-0.5 text-[12px] text-ink-2">
            {l.recent.map((t, i) => (
              <div key={i} className="flex gap-2">
                <span className="tabular-nums text-ink-3">{t.date.slice(5)}</span>
                <span className="min-w-0 flex-1 truncate">{t.description}</span>
                <span className="tabular-nums">{money(t.amount)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="space-y-2">
        <select
          className={cn(inputCls, "w-full")}
          disabled={!canEdit}
          value={l.accountId ?? ""}
          onChange={(e) => update({ accountId: e.target.value || null })}
        >
          <option value="">Don't sync</option>
          <optgroup label="Budget accounts">
            {budgetAccounts.map((a) => (
              <option key={a.id} value={a.id} disabled={taken.has(a.id) && a.id !== l.accountId}>
                {a.name}
              </option>
            ))}
          </optgroup>
          <optgroup label="Tracking accounts">
            {tracking.map((a) => (
              <option key={a.id} value={a.id} disabled={taken.has(a.id) && a.id !== l.accountId}>
                {a.name}
              </option>
            ))}
          </optgroup>
        </select>
        {account && (
          <div className="space-y-1.5 text-[12px]">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              {!account.onBudget && (
                <select
                  className={cn(inputCls, "h-7")}
                  disabled={!canEdit}
                  value={l.mode}
                  onChange={(e) => update({ mode: e.target.value as "transactions" | "balance" })}
                >
                  <option value="balance">Follow balance only</option>
                  <option value="transactions">Import transactions</option>
                </select>
              )}
              {l.mode === "transactions" && (
                <>
                  <label className="flex items-center gap-1.5 text-ink-2">
                    From
                    <input
                      type="date"
                      className={cn(inputCls, "h-7")}
                      disabled={!canEdit}
                      value={l.syncFrom}
                      onChange={(e) => e.target.value && update({ syncFrom: e.target.value })}
                    />
                  </label>
                  <label className="flex items-center gap-1.5 text-ink-2" title="Some banks report purchases as positive amounts">
                    <input
                      type="checkbox"
                      checked={l.flipAmounts}
                      disabled={!canEdit}
                      onChange={(e) => update({ flipAmounts: e.target.checked })}
                      className="accent-[var(--color-brand)]"
                    />
                    Flip signs
                  </label>
                </>
              )}
            </div>
            <LinkStatus link={l} />
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Whether Pine agrees with the bank. Banks report posted transactions only, so the comparison is
 * against Pine's CLEARED balance; uncleared entries (pending at the bank) are shown separately.
 */
function LinkStatus({ link: l }: { link: Link }) {
  const money = useMoney();
  if (!l.lastSyncedAt) return <p className="text-ink-3">Not synced yet. Click Sync now.</p>;
  if (l.mode === "balance") return <p className="text-ink-3">Follows the bank balance. Synced {ago(l.lastSyncedAt)}.</p>;
  if (l.expectedBalance === null || l.pineCleared === null) return null;
  const diff = l.expectedBalance - l.pineCleared;
  const pending = (l.pineBalance ?? 0) - l.pineCleared;
  const investment = l.accountType === "INVESTMENT";
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {diff === 0 ? (
          <span className="rounded-md bg-pos px-1.5 py-0.5 text-[12px] font-semibold text-pos-ink">Cleared balance matches</span>
        ) : (
          <span className="rounded-md bg-neg-soft px-1.5 py-0.5 text-[12px] font-semibold text-neg-soft-ink">
            Cleared balance off by {money(Math.abs(diff))}
          </span>
        )}
        <span className="text-ink-3">Synced {ago(l.lastSyncedAt)}</span>
      </div>
      <p className="text-ink-2">
        Bank {money(l.expectedBalance)} · Pine cleared {money(l.pineCleared)}
        {pending !== 0 && <> · {money(pending)} uncleared</>}
      </p>
      {diff !== 0 && (
        <p className="text-ink-3">
          {investment
            ? "Investment balances change with the market, so transactions alone never add up. Use “Follow balance only”."
            : `Pine has ${diff > 0 ? "more spending" : "less spending"} than the bank. Look for a cleared row the bank doesn't have, or reconcile the account to record the difference.`}
        </p>
      )}
    </div>
  );
}
