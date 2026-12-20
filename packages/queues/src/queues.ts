import { createQueueClient } from "./client";

const globalForQueues = globalThis as unknown as {
  queues: ReturnType<typeof createQueueClient> | undefined;
};

export const queues =
  globalForQueues.queues ??
  createQueueClient({
    database: {
      connectionString: getUrl(),
    },
  });

if (process.env.NODE_ENV !== "production") {
  globalForQueues.queues = queues;
}

function getUrl() {
  const DATABASE_URL = process.env.DATABASE_URL;

  if (!DATABASE_URL) {
    throw new Error("DATABASE_URL is required");
  }

  const url = new URL(DATABASE_URL);

  // Remote databases get SSL unless the URL says otherwise (e.g. sslmode=disable for the
  // Postgres container in docker-compose.yml).
  const isSecureDb = !DATABASE_URL.includes("localhost") && !url.searchParams.has("sslmode");

  if (isSecureDb) {
    url.searchParams.set("sslmode", "no-verify");
  }

  return url.toString();
}
