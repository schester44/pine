import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, Bot, Check, Copy, KeyRound, Plug, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DataPanel, DataPanelBody, DataPanelHeader } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  createMcpKeyAction,
  deleteMcpKeyAction,
  disconnectMcpAppAction,
  getMcpSettingsAction,
} from "@/entities/mcp/actions";
import { title } from "@/lib/meta";
import { formatDateTime } from "@/lib/formatting";

export const Route = createFileRoute("/_authed/developers/mcp")({
  loader: () => getMcpSettingsAction(),
  component: McpPage,
  head: () => ({ meta: [{ title: title("MCP") }] }),
});

const TOOLS: Array<[string, string]> = [
  ["get_overview", "To-dos, net worth, balances, spending pace"],
  ["get_budget_month", "Plan: Ready to Assign, categories, targets"],
  ["get_category", "One category's history and transactions"],
  ["list_accounts", "Balances, cleared/uncleared, sync status"],
  ["search_transactions", "Filter by account, category, payee, date, amount"],
  ["get_spending", "Spending by category or group over months"],
  ["get_income_expense", "Income vs expense per month"],
  ["get_net_worth", "Month-end net worth, assets and debts"],
  ["get_savings_rate", "Income, spending and savings rate"],
  ["get_age_of_money", "Age of Money now and by month"],
  ["get_investments", "Holdings, value, gains, buys and sells"],
  ["get_loan", "Loan payoff and projections"],
  ["list_payees", "Payees by total spent"],
  ["list_budgets", "Household budgets and owners"],
];

function McpPage() {
  const data = Route.useLoaderData();
  return (
    <div className="space-y-4">
      <ConnectPanel endpoint={data.endpoint} />
      <AppsPanel apps={data.apps} />
      <KeysPanel keys={data.keys} />
      <DataPanel>
        <DataPanelHeader title="Tools" icon={<Bot />} />
        <DataPanelBody>
          <div className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
            {TOOLS.map(([name, what]) => (
              <div key={name} className="flex items-baseline gap-2 text-[13px]">
                <code className="font-mono text-ink">{name}</code>
                <span className="text-ink-3">{what}</span>
              </div>
            ))}
          </div>
        </DataPanelBody>
      </DataPanel>
    </div>
  );
}

// ─── Connect ────────────────────────────────────────────────────────────────

function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="shrink-0 rounded-full"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      <span className="ml-1.5">{done ? "Copied" : label}</span>
    </Button>
  );
}

function Snippet({ code }: { code: string }) {
  return (
    <div className="relative">
      <pre className="overflow-x-auto rounded-lg border border-line bg-surface-2 p-3 pr-24 font-mono text-[12px] leading-relaxed text-ink">{code}</pre>
      <div className="absolute right-2 top-2">
        <CopyButton text={code} />
      </div>
    </div>
  );
}

function ConnectPanel({ endpoint }: { endpoint: string }) {
  const piOAuth = `pi mcp add pine --url ${endpoint}\npi mcp login pine`;
  const claudeOAuth = `claude mcp add --transport http pine ${endpoint}\n# then run /mcp in Claude Code and choose "Authenticate"`;
  const piKey = `export PINE_API_KEY=pine_…\npi mcp add pine --url ${endpoint} --bearer-token-env-var PINE_API_KEY`;
  const claudeKey = `claude mcp add --transport http pine ${endpoint} \\\n  --header "Authorization: Bearer $PINE_API_KEY"`;
  const json = JSON.stringify({ mcpServers: { pine: { url: endpoint, headers: { Authorization: "Bearer ${PINE_API_KEY}" } } } }, null, 2);

  return (
    <DataPanel>
      <DataPanelHeader title="Connect an assistant" icon={<Plug />} />
      <DataPanelBody className="space-y-4">
        <div className="flex items-center gap-2">
          <code className="min-w-0 flex-1 truncate rounded-lg border border-line bg-surface-2 px-3 py-2 font-mono text-[13px]">{endpoint}</code>
          <CopyButton text={endpoint} label="Copy URL" />
        </div>
        <p className="text-[13px] text-ink-2">
          Most clients sign in with your Pine account: add the URL, and the client opens a Pine page asking you to allow it. For clients
          that only take a fixed header, create an API key below.
        </p>
        <Tabs defaultValue="pi">
          <TabsList>
            <TabsTrigger value="pi">pi</TabsTrigger>
            <TabsTrigger value="claude">Claude Code</TabsTrigger>
            <TabsTrigger value="chatgpt">ChatGPT / Claude.ai</TabsTrigger>
            <TabsTrigger value="key">API key (any client)</TabsTrigger>
          </TabsList>
          <TabsContent value="pi" className="space-y-2 pt-2">
            <Snippet code={piOAuth} />
            <p className="text-[12px] text-ink-3">Or with an API key:</p>
            <Snippet code={piKey} />
          </TabsContent>
          <TabsContent value="claude" className="space-y-2 pt-2">
            <Snippet code={claudeOAuth} />
            <p className="text-[12px] text-ink-3">Or with an API key:</p>
            <Snippet code={claudeKey} />
          </TabsContent>
          <TabsContent value="chatgpt" className="pt-2 text-[13px] text-ink-2 space-y-2">
            <p>
              Add a custom connector (ChatGPT: Settings → Apps &amp; Connectors → Create; Claude.ai: Settings → Connectors → Add custom
              connector), paste the URL above, and choose OAuth. You'll be sent to Pine to allow it.
            </p>
            <p className="text-ink-3">
              Those services connect from the internet, so this only works once Pine is reachable at a public HTTPS address.
            </p>
          </TabsContent>
          <TabsContent value="key" className="pt-2">
            <Snippet code={json} />
          </TabsContent>
        </Tabs>
      </DataPanelBody>
    </DataPanel>
  );
}

// ─── Connected apps (OAuth) ─────────────────────────────────────────────────

type App = Awaited<ReturnType<typeof getMcpSettingsAction>>["apps"][number];

function AppsPanel({ apps }: { apps: App[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const disconnect = async (app: App) => {
    setBusy(app.id);
    try {
      await disconnectMcpAppAction({ data: { consentId: app.id } });
      await router.invalidate();
      toast.success(`${app.name} disconnected`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't disconnect");
    } finally {
      setBusy(null);
    }
  };
  return (
    <DataPanel>
      <DataPanelHeader title="Connected apps" icon={<Bot />} />
      {apps.length === 0 ? (
        <DataPanelBody className="text-[13px] text-ink-3">No apps connected with sign-in yet.</DataPanelBody>
      ) : (
        <ul className="divide-y divide-line">
          {apps.map((app) => (
            <li key={app.id} className="flex items-center gap-4 px-4 py-2.5 text-[14px]">
              <div className="min-w-0 flex-1">
                <div className="font-semibold">{app.name}</div>
                <div className="truncate text-[12px] text-ink-3">
                  {app.host ? `${app.host} · ` : ""}connected {formatDateTime(new Date(app.connectedAt))}
                  {app.lastUsed ? ` · last sign-in ${formatDateTime(new Date(app.lastUsed))}` : ""}
                </div>
              </div>
              <ConfirmButton
                title={`Disconnect ${app.name}?`}
                body="It loses access right away and has to ask again to reconnect."
                action="Disconnect"
                disabled={busy === app.id}
                onConfirm={() => disconnect(app)}
              />
            </li>
          ))}
        </ul>
      )}
    </DataPanel>
  );
}

// ─── API keys ───────────────────────────────────────────────────────────────

type Key = Awaited<ReturnType<typeof getMcpSettingsAction>>["keys"][number];

function KeysPanel({ keys }: { keys: Key[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const remove = async (k: Key) => {
    setBusy(k.id);
    try {
      await deleteMcpKeyAction({ data: { keyId: k.id } });
      await router.invalidate();
      toast.success("API key revoked");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't revoke the key");
    } finally {
      setBusy(null);
    }
  };
  return (
    <DataPanel>
      <DataPanelHeader
        title="API keys"
        icon={<KeyRound />}
        actions={
          <Button size="sm" className="rounded-full" onClick={() => setOpen(true)}>
            <Plus className="size-3.5" />
            <span className="ml-1">New key</span>
          </Button>
        }
      />
      {keys.length === 0 ? (
        <DataPanelBody className="text-[13px] text-ink-3">
          No API keys. You only need one for clients that can't sign in (a fixed Authorization header).
        </DataPanelBody>
      ) : (
        <ul className="divide-y divide-line">
          {keys.map((k) => {
            const expired = k.expiresAt && new Date(k.expiresAt) < new Date();
            return (
              <li key={k.id} className="flex items-center gap-4 px-4 py-2.5 text-[14px]">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold">{k.name ?? "Unnamed key"}</span>
                    <code className="font-mono text-[12px] text-ink-3">{k.start}…</code>
                    {expired && <span className="rounded-full bg-surface-3 px-2 py-0.5 text-[11px] text-ink-2">Expired</span>}
                  </div>
                  <div className="text-[12px] text-ink-3">
                    created {formatDateTime(new Date(k.createdAt))}
                    {k.lastRequest ? ` · last used ${formatDateTime(new Date(k.lastRequest))}` : " · never used"}
                    {k.expiresAt && !expired ? ` · expires ${formatDateTime(new Date(k.expiresAt))}` : ""}
                  </div>
                </div>
                <ConfirmButton
                  title="Revoke this API key?"
                  body="Anything using it stops working right away."
                  action="Revoke"
                  disabled={busy === k.id}
                  onConfirm={() => remove(k)}
                />
              </li>
            );
          })}
        </ul>
      )}
      <NewKeyDialog open={open} onOpenChange={setOpen} />
    </DataPanel>
  );
}

function NewKeyDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [expires, setExpires] = useState<string>("none");
  const [created, setCreated] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const close = (v: boolean) => {
    onOpenChange(v);
    if (!v) {
      setCreated(null);
      setName("");
      setExpires("none");
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const r = await createMcpKeyAction({ data: { name, expiresInDays: expires === "none" ? null : Number(expires) } });
      setCreated(r.key);
      await router.invalidate();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't create the key");
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-w-lg">
        {created ? (
          <>
            <DialogHeader>
              <DialogTitle>Copy your API key</DialogTitle>
              <DialogDescription>It's shown only once. Anyone with it can read your household's budgets.</DialogDescription>
            </DialogHeader>
            <div className="flex items-start gap-2 rounded-lg border border-warn/40 bg-warn/10 p-3 text-[13px]">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              Store it in your password manager or an environment variable, not in a shared config file.
            </div>
            <div className="flex gap-2">
              <Input readOnly value={created} className="font-mono text-[13px]" onFocus={(e) => e.currentTarget.select()} />
              <CopyButton text={created} />
            </div>
            <div className="flex justify-end">
              <Button className="rounded-full" onClick={() => close(false)}>
                Done
              </Button>
            </div>
          </>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <DialogHeader>
              <DialogTitle>New API key</DialogTitle>
              <DialogDescription>For MCP clients configured with a fixed Authorization header. Read-only.</DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5">
              <Label htmlFor="key-name">Name</Label>
              <Input id="key-name" placeholder="pi on my laptop" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
            </div>
            <div className="space-y-1.5">
              <Label>Expires</Label>
              <div className="flex flex-wrap gap-1.5">
                {[
                  ["30", "30 days"],
                  ["90", "90 days"],
                  ["365", "1 year"],
                  ["none", "Never"],
                ].map(([v, label]) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setExpires(v!)}
                    className={`rounded-full border px-3 py-1 text-[13px] ${expires === v ? "border-brand bg-brand-soft text-brand-strong" : "border-line text-ink-2"}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" className="rounded-full" onClick={() => close(false)}>
                Cancel
              </Button>
              <Button type="submit" className="rounded-full" disabled={loading || !name.trim()}>
                {loading ? "Creating…" : "Create key"}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ConfirmButton(props: { title: string; body: string; action: string; disabled?: boolean; onConfirm: () => void }) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="ghost" size="sm" disabled={props.disabled} aria-label={props.action}>
          <Trash2 className="size-4" />
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{props.title}</AlertDialogTitle>
          <AlertDialogDescription>{props.body}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={props.onConfirm}>{props.action}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
