import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_authed/developers/")({
  beforeLoad: () => {
    throw redirect({ to: "/developers/mcp" });
  },
});
