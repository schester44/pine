// OAuth consent for MCP clients (Claude, ChatGPT, pi…). Better Auth redirects here with a signed
// copy of the authorization request; Allow/Deny posts it back via authClient.oauth2.consent.
import { createFileRoute, redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders, getRequestUrl } from "@tanstack/react-start/server";
import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { useState } from "react";
import { ShieldCheck } from "lucide-react";
import { auth } from "@/lib/auth";
import { authClient } from "@/lib/auth-client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";

const SCOPE_TEXT: Record<string, string> = {
  "budget:read": "Read every budget in your household: plan, accounts, transactions, reports and investments",
  openid: "Know who you are",
  profile: "See your name",
  email: "See your email address",
  offline_access: "Stay connected until you revoke it",
};

const loadConsent = createServerFn({ method: "GET" }).handler(async () => {
  const headers = getRequestHeaders();
  const session = await auth.api.getSession({ headers });
  const url = getRequestUrl();
  if (!session) throw redirect({ href: `/login${url.search}` });

  // Only the signed parameters count; anything else in the URL is ignored.
  const params = url.searchParams;
  const signed = new Set(["sig", "ba_param", ...params.getAll("ba_param")]);
  const query = new URLSearchParams([...params].filter(([k]) => signed.has(k)));
  const { secret } = await auth.$context;
  if (!(await verifyOAuthQueryParams(query.toString(), secret))) {
    return { ok: false as const, error: "This authorization link is invalid or has expired. Start the connection again from your app." };
  }

  const clientId = query.get("client_id") ?? "";
  const client = await auth.api.getOAuthClientPublic({ query: { client_id: clientId }, headers }).catch(() => null);
  if (!client) return { ok: false as const, error: "Unknown application." };

  const redirectUri = query.get("redirect_uri") ?? "";
  let destination = redirectUri;
  try {
    const u = new URL(redirectUri);
    if (u.host) destination = u.host;
  } catch {}
  let clientHost: string | null = null;
  try {
    if (clientId.startsWith("https://")) clientHost = new URL(clientId).host;
  } catch {}

  return {
    ok: true as const,
    user: { name: session.user.name, email: session.user.email },
    client: { name: client.client_name ?? "An application", uri: client.client_uri?.startsWith("https:") ? client.client_uri : null },
    clientHost,
    destination,
    scopes: (query.get("scope") ?? "").split(" ").filter(Boolean),
  };
});

export const Route = createFileRoute("/oauth/consent")({
  loader: () => loadConsent(),
  component: ConsentPage,
  head: () => ({ meta: [{ title: "Connect to Pine" }] }),
});

function ConsentPage() {
  const data = Route.useLoaderData();
  const [busy, setBusy] = useState<"allow" | "deny" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const decide = async (accept: boolean) => {
    setBusy(accept ? "allow" : "deny");
    setError(null);
    const { error } = await authClient.oauth2.consent({ accept });
    if (error) {
      setError(error.message ?? "Something went wrong.");
      setBusy(null);
    }
    // On success the auth client sends the browser back to the application.
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-page px-4">
      <Card className="max-w-md w-full">
        {!data.ok ? (
          <CardContent className="py-8 text-center text-[14px] text-ink-2">{data.error}</CardContent>
        ) : (
          <>
            <CardHeader className="space-y-3 text-center">
              <ShieldCheck className="mx-auto size-8 text-brand-strong" />
              <h1 className="text-xl font-semibold tracking-tight">Connect {data.client.name} to Pine?</h1>
              <CardDescription className="text-[14px] text-pretty">
                Signed in as {data.user.name} ({data.user.email}).
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="rounded-panel border border-line bg-surface-2 px-4 py-3 text-[13px] text-ink-2 space-y-1">
                <div>
                  <span className="text-ink-3">Application says it is </span>
                  <span className="font-semibold text-ink">{data.client.name}</span>
                  {data.client.uri && (
                    <>
                      {" "}
                      (<a className="underline" href={data.client.uri} target="_blank" rel="noreferrer">
                        {new URL(data.client.uri).host}
                      </a>)
                    </>
                  )}
                </div>
                {data.clientHost && (
                  <div>
                    <span className="text-ink-3">Registered by </span>
                    <span className="font-mono">{data.clientHost}</span>
                  </div>
                )}
                <div>
                  <span className="text-ink-3">Access is sent to </span>
                  <span className="font-mono break-all">{data.destination}</span>
                </div>
              </div>

              <div>
                <p className="text-[13px] font-semibold text-ink mb-2">It will be able to:</p>
                <ul className="space-y-1.5 text-[14px] text-ink-2">
                  {data.scopes
                    .filter((s) => SCOPE_TEXT[s])
                    .map((s) => (
                      <li key={s} className="flex gap-2">
                        <span className="text-brand-strong">•</span>
                        {SCOPE_TEXT[s]}
                      </li>
                    ))}
                </ul>
                <p className="mt-3 text-[13px] text-ink-3">It can't change anything. You can disconnect it any time under Developers → MCP.</p>
              </div>

              {error && <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{error}</div>}

              <div className="flex gap-3">
                <Button variant="outline" className="flex-1 rounded-full" disabled={!!busy} onClick={() => decide(false)}>
                  {busy === "deny" ? "Cancelling…" : "Cancel"}
                </Button>
                <Button className="flex-1 rounded-full" disabled={!!busy} onClick={() => decide(true)}>
                  {busy === "allow" ? "Connecting…" : "Allow"}
                </Button>
              </div>
            </CardContent>
          </>
        )}
      </Card>
    </div>
  );
}
