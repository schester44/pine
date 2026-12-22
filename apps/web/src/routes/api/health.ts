// Liveness + database check for Docker healthchecks, deploys and uptime monitors. No auth.
import { createFileRoute } from "@tanstack/react-router";
import { db } from "@pine/db";

const version = process.env.PINE_VERSION ?? "dev";

export const Route = createFileRoute("/api/health")({
  server: {
    handlers: {
      GET: async () => {
        try {
          await db.$queryRaw`SELECT 1`;
          return Response.json({ status: "ok", version });
        } catch {
          return Response.json({ status: "error", version }, { status: 503 });
        }
      },
    },
  },
});
