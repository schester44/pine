import "@pine/observe/instrument";
import handler, { createServerEntry } from "@tanstack/react-start/server-entry";

export default createServerEntry({
  async fetch(request) {
    // OAuth / MCP discovery documents live at the domain root (RFC 8414, RFC 9728), outside the
    // /api/auth mount. Better Auth's MCP plugin answers them.
    if (new URL(request.url).pathname.startsWith("/.well-known/")) {
      const { auth } = await import("@/lib/auth");
      const response = await auth.handler(request);
      if (response.status !== 404) return response;
    }
    return handler.fetch(request);
  },
});
