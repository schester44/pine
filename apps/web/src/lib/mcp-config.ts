/** Public base URL of the app (BETTER_AUTH_URL), without a trailing slash. */
export const APP_URL = (process.env.BETTER_AUTH_URL ?? "http://localhost:3000").replace(/\/$/, "");

/** The MCP endpoint. OAuth access tokens are bound to this exact URL (their `aud`). */
export const MCP_RESOURCE = `${APP_URL}/api/mcp`;

/** Read-only for now. Add "budget:write" when write tools exist. */
export const MCP_SCOPES = ["budget:read"] as const;

/** Personal access tokens start with this, so they're easy to recognize. */
export const API_KEY_PREFIX = "pine_";
