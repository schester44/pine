// MCP endpoint (Streamable HTTP, stateless). Serves the 2026-07-28 protocol and, for clients that
// haven't moved yet, 2025-era requests through the SDK's stateless fallback.
//
// Auth: a personal API key ("Authorization: Bearer pine_…") or an OAuth access token from the
// Better Auth MCP plugin. Without either, the 401 carries the RFC 9728 WWW-Authenticate header
// that sends MCP clients through OAuth sign-in.
import { createFileRoute } from "@tanstack/react-router";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { requireMcpAuth } from "@better-auth/mcp";
import { auth } from "@/lib/auth";
import { MCP_RESOURCE, MCP_SCOPES } from "@/lib/mcp-config";
import { apiKeyFrom, callerFor, verifyPersonalKey, type McpCaller } from "@/lib/mcp/auth";
import { createPineMcpServer } from "@/lib/mcp/tools";
import { logger } from "@/lib/logger";
import { db } from "@pine/db";

const handler = createMcpHandler(
  ({ authInfo }) => createPineMcpServer(authInfo!.extra!.caller as McpCaller),
  {
    legacy: "stateless",
    onerror: (error) => logger.warn({ msg: "mcp request failed", error: error.message }),
  },
);

function serve(request: Request, caller: McpCaller, token: string, scopes: string[]) {
  return handler.fetch(request, {
    authInfo: { token, clientId: caller.clientId, scopes, resource: new URL(MCP_RESOURCE), extra: { caller } },
  });
}

const forbidden = (message: string) =>
  Response.json({ jsonrpc: "2.0", error: { code: -32001, message }, id: null }, { status: 403 });

const viaOAuth = requireMcpAuth(
  auth,
  async (request, claims) => {
    const clientId = String(claims.azp ?? claims.client_id ?? "");
    // Access tokens are JWTs and can't be revoked; disconnecting an app deletes its consent,
    // which cuts it off here right away instead of when the token expires.
    const consent = claims.sub && clientId ? await db.oauthConsent.findFirst({ where: { userId: claims.sub, clientId }, select: { id: true } }) : null;
    if (!consent) return forbidden("This app was disconnected from Pine. Sign in again to reconnect.");
    const caller = await callerFor(claims.sub!, "oauth", clientId);
    if (!caller) return forbidden("This account has no Pine household.");
    const token = request.headers.get("authorization")!.replace(/^\S+\s+/, "");
    return serve(request, caller, token, String(claims.scope ?? "").split(" ").filter(Boolean));
  },
  { resource: MCP_RESOURCE, requiredScopes: [...MCP_SCOPES] },
);

async function handle(request: Request): Promise<Response> {
  const key = apiKeyFrom(request);
  if (!key) return viaOAuth(request);
  const verified = await verifyPersonalKey(key);
  if (!verified) {
    return Response.json(
      { jsonrpc: "2.0", error: { code: -32001, message: "Invalid or revoked Pine API key." }, id: null },
      { status: 401 },
    );
  }
  const caller = await callerFor(verified.userId, "api-key", `api-key:${verified.keyId}`);
  if (!caller) return forbidden("This account has no Pine household.");
  return serve(request, caller, key, [...MCP_SCOPES]);
}

export const Route = createFileRoute("/api/mcp")({
  server: {
    handlers: {
      POST: ({ request }) => handle(request),
      GET: ({ request }) => handle(request),
      DELETE: ({ request }) => handle(request),
    },
  },
});
