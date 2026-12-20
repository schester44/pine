// Developers → MCP: personal API keys and connected OAuth apps for the signed-in user.
import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";
import { db } from "@pine/db";
import { auth } from "@/lib/auth";
import { actionAuth } from "@/middleware/auth";
import { actionTracingMiddleware } from "@/middleware/tracing";
import { MCP_RESOURCE } from "@/lib/mcp-config";

const mw = [actionTracingMiddleware, actionAuth] as const;

export const getMcpSettingsAction = createServerFn({ method: "GET" })
  .middleware(mw)
  .handler(async ({ context }) => {
    const userId = context.user.id;
    const [keys, consents, tokens] = await Promise.all([
      db.apikey.findMany({
        where: { referenceId: userId },
        orderBy: { createdAt: "desc" },
        select: { id: true, name: true, start: true, enabled: true, createdAt: true, lastRequest: true, expiresAt: true },
      }),
      db.oauthConsent.findMany({
        where: { userId },
        orderBy: { updatedAt: "desc" },
        include: { client: { select: { clientId: true, name: true, uri: true, redirectUris: true } } },
      }),
      // Last time each client got a token (sign-in or refresh), as "last used".
      db.oauthRefreshToken.groupBy({ by: ["clientId"], where: { userId }, _max: { createdAt: true } }),
    ]);
    const lastUsed = new Map(tokens.map((t) => [t.clientId, t._max.createdAt]));
    return {
      endpoint: MCP_RESOURCE,
      keys: keys.map((k) => ({ ...k, createdAt: k.createdAt.toISOString(), lastRequest: k.lastRequest?.toISOString() ?? null, expiresAt: k.expiresAt?.toISOString() ?? null })),
      apps: consents.map((c) => {
        let host: string | null = null;
        try {
          host = new URL(c.client.redirectUris[0] ?? "").host || null;
        } catch {}
        return {
          id: c.id,
          clientId: c.clientId,
          name: c.client.name ?? "Unnamed app",
          host,
          scopes: c.scopes,
          connectedAt: c.createdAt.toISOString(),
          lastUsed: lastUsed.get(c.clientId)?.toISOString() ?? null,
        };
      }),
    };
  });

export const createMcpKeyAction = createServerFn({ method: "POST" })
  .middleware(mw)
  .validator(z.object({ name: z.string().trim().min(1).max(64), expiresInDays: z.number().int().positive().max(3650).nullable() }))
  .handler(async ({ data }) => {
    const key = await auth.api.createApiKey({
      headers: getRequestHeaders(),
      body: { name: data.name, expiresIn: data.expiresInDays ? data.expiresInDays * 86_400 : undefined },
    });
    return { id: key.id, key: key.key };
  });

export const deleteMcpKeyAction = createServerFn({ method: "POST" })
  .middleware(mw)
  .validator(z.object({ keyId: z.string() }))
  .handler(async ({ data }) => {
    await auth.api.deleteApiKey({ headers: getRequestHeaders(), body: { keyId: data.keyId } });
    return { ok: true };
  });

/** Disconnects an app: forgets the consent and revokes its refresh tokens, so it must ask again. */
export const disconnectMcpAppAction = createServerFn({ method: "POST" })
  .middleware(mw)
  .validator(z.object({ consentId: z.string() }))
  .handler(async ({ data, context }) => {
    const consent = await db.oauthConsent.findFirst({ where: { id: data.consentId, userId: context.user.id } });
    if (!consent) return { ok: true };
    await db.$transaction([
      db.oauthRefreshToken.updateMany({ where: { userId: context.user.id, clientId: consent.clientId, revoked: null }, data: { revoked: new Date() } }),
      db.oauthAccessToken.deleteMany({ where: { userId: context.user.id, clientId: consent.clientId } }),
      db.oauthConsent.delete({ where: { id: consent.id } }),
    ]);
    return { ok: true };
  });
