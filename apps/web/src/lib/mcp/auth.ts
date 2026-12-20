// Who is calling /api/mcp. Two kinds of bearer token are accepted:
// - OAuth access tokens (JWTs) issued by the Better Auth MCP plugin to clients like Claude,
//   ChatGPT or pi after the user approves them on /oauth/consent;
// - personal API keys ("pine_…") created on the Developers page, for clients configured with a
//   static Authorization header.
// Either way the result is the same Ctx the web UI uses, so access rules are identical: read any
// budget in the user's household.
import { db } from "@pine/db";
import type { Ctx } from "@pine/budget-server/budget-service";
import { auth } from "@/lib/auth";
import { API_KEY_PREFIX } from "@/lib/mcp-config";

export type McpCaller = Ctx & { userName: string; via: "oauth" | "api-key"; clientId: string };

/** The bearer token, if it's a Pine personal API key. */
export function apiKeyFrom(request: Request): string | null {
  const header = request.headers.get("authorization") ?? "";
  const token = header.replace(/^Bearer\s+/i, "").trim();
  return token.startsWith(API_KEY_PREFIX) ? token : null;
}

/** Verifies a personal API key. Returns the owner's user id, or null when invalid. */
export async function verifyPersonalKey(key: string): Promise<{ userId: string; keyId: string } | null> {
  const result = await auth.api.verifyApiKey({ body: { key } }).catch(() => null);
  if (!result?.valid || !result.key) return null;
  return { userId: result.key.referenceId, keyId: result.key.id };
}

/** Builds the caller context: the user plus their household (organization). */
export async function callerFor(userId: string, via: McpCaller["via"], clientId: string): Promise<McpCaller | null> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { name: true, banned: true, members: { select: { organizationId: true }, orderBy: { createdAt: "asc" }, take: 1 } },
  });
  const organizationId = user?.members[0]?.organizationId;
  if (!user || user.banned || !organizationId) return null;
  return { userId, organizationId, userName: user.name, via, clientId };
}
