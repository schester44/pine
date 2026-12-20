import { db } from "@pine/db";
import { betterAuth, Session } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { organization } from "better-auth/plugins/organization";
import { admin as adminPlugin } from "better-auth/plugins/admin";
import { customSession, jwt } from "better-auth/plugins";
import { apiKey } from "@better-auth/api-key";
import { mcp } from "@better-auth/mcp";
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { tanstackStartCookies } from "better-auth/tanstack-start";
import { ac, admin, member } from "./auth/permissions";
import type { Role } from "./auth/roles";
import { API_KEY_PREFIX, MCP_RESOURCE, MCP_SCOPES } from "./mcp-config";

// Options are defined separately so customSession can infer the correct types
// Ref: https://www.better-auth.com/docs/concepts/session-management#caveats-on-customizing-session-response
const options = {
  databaseHooks: {
    session: {
      create: {
        before: async (session: Session) => {
          const dbMember = await db.member.findFirst({
            where: {
              userId: session.userId,
            },
          });

          return {
            data: {
              ...session,
              activeOrganizationId: dbMember?.organizationId || null,
            },
          };
        },
      },
    },
  },
  plugins: [
    organization({
      ac,
      roles: {
        admin,
        member,
      },
      allowUserToCreateOrganization: true,
      creatorRole: "admin",
    }),
  ],
};

export const auth = betterAuth({
  appName: "Pine",
  // BETTER_AUTH_URL is the public URL (OAuth issuer and MCP token audience). Keep plain
  // localhost working in development too.
  trustedOrigins: process.env.NODE_ENV === "production" ? [] : ["http://localhost:3000"],
  telemetry: {
    enabled: false,
  },

  database: prismaAdapter(db, {
    provider: "postgresql",
  }),

  socialProviders: {
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID as string,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET as string,
    },
  },

  emailAndPassword: {
    enabled: true,
  },

  session: {
    cookieCache: {
      enabled: false,
    },
  },

  ...options,

  // The JWT plugin's own session-token endpoint is unused and would hand out
  // tokens signed with the same key as MCP access tokens.
  disabledPaths: ["/token"],

  plugins: [
    ...options.plugins,
    adminPlugin(),
    jwt({ disableSettingJwtHeader: true }),
    // OAuth 2.1 authorization server for MCP clients (Claude, ChatGPT, pi).
    mcp({
      loginPage: "/login",
      consentPage: "/oauth/consent",
      resource: MCP_RESOURCE,
      scopes: ["openid", "profile", "email", "offline_access", ...MCP_SCOPES],
      resources: [{ identifier: MCP_RESOURCE, name: "Pine MCP", allowedScopes: [...MCP_SCOPES, "openid", "profile", "email", "offline_access"] }],
      // Clients that don't publish a Client ID Metadata Document (e.g. ChatGPT
      // connectors) still register themselves. They only get the MCP scopes and
      // still need the user's consent.
      allowDynamicClientRegistration: true,
      allowUnauthenticatedClientRegistration: true,
      clientRegistrationDefaultApplicationType: "infer",
      clientRegistrationDefaultScopes: ["openid", "profile", "offline_access", ...MCP_SCOPES],
      refreshTokenReuseInterval: 0,
    }),
    cimd({ fetchClientMetadataResource, metadataProfile: "mcp-2026-07-28" }),
    // Personal access tokens for MCP clients configured with a static header.
    apiKey({
      defaultPrefix: API_KEY_PREFIX,
      enableMetadata: true,
      rateLimit: { enabled: false },
    }),
    customSession(async ({ user, session }) => {
      const dbMember = await db.member.findFirst({
        where: {
          userId: user.id,
          organizationId:
            (session as Record<string, unknown>).activeOrganizationId as
              | string
              | undefined,
        },
      });

      return {
        role: (dbMember?.role as Role) || null,
        user,
        session,
      };
    }, options),
    tanstackStartCookies(), // Must be last
  ],
});
