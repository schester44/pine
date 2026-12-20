import { z } from "zod";
import type { JobWithMetadata, SendOptions, WorkOptions } from "pg-boss";
import type { Logger } from "@pine/observe";

export interface QueueDefinition<T extends z.ZodType> {
  name: string;
  schema: T;
  findJob: (id: string) => Promise<JobWithMetadata<z.infer<T>> | null>;
  schedule: (options: { cron: string }) => Promise<void>;
  send: (
    data: z.infer<T>,
    options?: SendOptions & { logger?: Logger },
  ) => Promise<string | null>;
  work: (
    handler: (job: JobWithMetadata<z.infer<T>>) => Promise<unknown>,
    options?: WorkOptions,
  ) => Promise<string>;
}
