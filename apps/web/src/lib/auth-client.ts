import { createAuthClient } from "better-auth/react";
import {
  customSessionClient,
  organizationClient,
} from "better-auth/client/plugins";
import { oauthProviderClient } from "@better-auth/oauth-provider/client";
import { apiKeyClient } from "@better-auth/api-key/client";
import { ac, admin, member } from "./auth/permissions";
import type { auth } from "./auth";

export const authClient = createAuthClient({
  plugins: [
    customSessionClient<typeof auth>(),
    // Resumes an OAuth (MCP client) authorization after sign-in and consent.
    oauthProviderClient(),
    apiKeyClient(),
    organizationClient({
      ac,
      roles: {
        admin,
        member,
      },
    }),
  ],
});

export const useSession = authClient.useSession;
