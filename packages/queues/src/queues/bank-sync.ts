import { z } from "zod";
import { queues } from "../queues";

export const bankSyncResult = z.object({
  imported: z.number(),
  matched: z.number(),
  adjusted: z.number(),
  errors: z.array(z.string()),
});

export const bankSyncQueue = queues.create({
  name: "bank-sync-connection",
  schema: z.object({ connectionId: z.uuid(), manual: z.boolean() }),
  // One queued, retrying or active job per connection across all workers.
  options: { policy: "exclusive", expireInSeconds: 1800, retryLimit: 2, retryDelay: 60, retryBackoff: true },
  allowSkippedSend: true,
});

export const bankSyncSweepQueue = queues.create({
  name: "bank-sync-sweep",
  schema: z.object({}).nullable(),
});
