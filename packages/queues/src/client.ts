import {
  trace,
  context,
  propagation,
  SpanStatusCode,
} from "@opentelemetry/api";

import {
  PgBoss,
  type ConstructorOptions,
  type Queue,
  type SendOptions,
} from "pg-boss";
import { z } from "zod";
import type { QueueDefinition } from "./types";
import type { Logger } from "@pine/observe";

interface QueueClientOptions {
  database: ConstructorOptions;
}

const tracer = trace.getTracer("queues");

export class QueueClient {
  private boss: PgBoss;
  private startup?: Promise<void>;
  private logger: Logger;

  private __testQueuedJobs: Array<{
    name: string;
    data: Record<string, unknown>;
  }> = [];

  constructor({ database }: QueueClientOptions) {
    this.boss = new PgBoss(database);

    this.boss.on("error", (error) => {
      this.logger?.error({
        msg: "PgBoss error",
        error,
      });
    });

    this.logger = {
      debug: (obj: object | string) => {
        console.debug(typeof obj === "string" ? obj : JSON.stringify(obj));
      },
      info: (obj: object | string) => {
        console.info(typeof obj === "string" ? obj : JSON.stringify(obj));
      },
      error: (obj: object | string) => {
        console.error(typeof obj === "string" ? obj : JSON.stringify(obj));
      },
      warn: (obj: object | string) => {
        console.warn(typeof obj === "string" ? obj : JSON.stringify(obj));
      },
    };
  }

  setLogger(logger: Logger) {
    this.logger = logger;
  }

  resetTestJobs() {
    this.__testQueuedJobs = [];
  }

  get testQueuedJobs() {
    return this.__testQueuedJobs;
  }

  start() {
    return this.startup ??= this.boss.start().then(() => {}).catch((error) => {
      this.startup = undefined;
      throw error;
    });
  }

  async stop() {
    await this.boss.stop();
    this.startup = undefined;
  }

  create<T extends z.ZodType>(config: {
    name: string;
    schema: T;
    options?: Omit<Queue, "name">;
    sendOptions?: SendOptions;
    allowSkippedSend?: boolean;
  }): QueueDefinition<T> {
    const { name, schema } = config;

    return {
      name,
      schema,
      findJob: async (id) => {
        await this.start();
        const [job] = await this.boss.findJobs(name, { id });
        return job ? { ...job, data: schema.parse(job.data) } : null;
      },
      schedule: async ({ cron }) => {
        await this.start();

        const queue = await this.boss.getQueue(name);

        if (!queue) {
          this.logger.debug({
            msg: `Creating queue: ${name}`,
          });

          await this.boss.createQueue(name, config.options);
        }

        this.logger.debug({
          msg: `Scheduling recurring job for queue: ${name} with cron: ${cron}`,
        });

        await this.boss.schedule(name, cron);
      },
      send: async (data, options) => {
        const logger = options?.logger || this.logger;

        return tracer.startActiveSpan(
          "queue.send",
          {
            attributes: {
              "queue.name": name,
              component: "producer",
            },
          },
          async (span) => {
            await this.start();

            const queue = await this.boss.getQueue(name);

            if (!queue) {
              logger.debug({
                msg: `Creating queue: ${name}`,
              });

              await this.boss.createQueue(name, config.options);
            }

            // Propagate trace context via W3C headers
            const carrier: Record<string, string> = {};
            propagation.inject(context.active(), carrier);

            try {
              const jobId = await this.boss.send(
                name,
                { ...(data as object), _traceCtx: carrier },
                {
                  ...(config.sendOptions || {}),
                  ...(options || {}),
                },
              );

              if (process.env.NODE_ENV === "test") {
                this.__testQueuedJobs.push({
                  name,
                  data: data as Record<string, unknown>,
                });
              }

              if (!jobId && !config.allowSkippedSend) {
                throw new Error("Failed to enqueue job - pg-boss returned null");
              }

              if (jobId) span.setAttribute("job.id", jobId);
              span.setAttribute("job.name", name);
              span.end();

              return jobId;
            } catch (error) {
              logger.error({
                msg: `Failed to send job to queue ${name}`,
                error,
              });

              span.setStatus({
                code: SpanStatusCode.ERROR,
                message:
                  error instanceof Error ? error.message : String(error),
              });
              span.recordException(error as Error);
              span.end();

              throw error;
            }
          },
        );
      },
      work: async (handler) => {
        await this.start();

        const queue = await this.boss.getQueue(name);

        if (!queue) {
          this.logger.debug({
            msg: `Creating queue: ${name}`,
          });

          await this.boss.createQueue(name, config.options);
        }

        return this.boss.work<
          { _traceCtx?: Record<string, string> } | null,
          unknown,
          { includeMetadata: true }
        >(name, { includeMetadata: true }, async ([job]) => {
          if (!job) return;

          const data = job.data || {};

          this.logger.debug({
            msg: "Processing job",
            jobId: job.id,
            queue: name,
          });

          // Extract propagated trace context
          const parentCtx = data._traceCtx
            ? propagation.extract(context.active(), data._traceCtx)
            : context.active();

          return context.with(parentCtx, () => {
            return tracer.startActiveSpan(
              "queue.work",
              {
                attributes: {
                  component: "consumer",
                  "job.id": job.id,
                  "job.name": job.name,
                  "job.retry_count": job.retryCount,
                  "job.retry_limit": job.retryLimit,
                },
              },
              async (span) => {
                try {
                  const validatedData = schema.parse(job.data);

                  const result = await handler({ ...job, data: validatedData });
                  span.end();
                  return result;
                } catch (error) {
                  const isWithinRetryLimit =
                    job.retryCount < job.retryLimit;

                  if (isWithinRetryLimit) {
                    this.logger.warn({
                      msg: "Error processing job, but within retry limit - marking as failed to allow retry",
                      details: {
                        jobId: job.id,
                        queue: name,
                        retryCount: job.retryCount,
                        retryLimit: job.retryLimit,
                      },
                      error:
                        error instanceof Error
                          ? error.message
                          : String(error),
                    });

                    await this.boss.fail(
                      job.name,
                      job.id,
                      error instanceof Error
                        ? error
                        : { message: String(error) },
                    );

                    span.end();
                    return;
                  }

                  this.logger.error({
                    msg: "Error processing job",
                    details: { jobId: job.id, queue: name },
                    error,
                  });

                  span.setStatus({
                    code: SpanStatusCode.ERROR,
                    message:
                      error instanceof Error
                        ? error.message
                        : String(error),
                  });
                  span.recordException(error as Error);
                  span.end();

                  throw error;
                }
              },
            );
          });
        });
      },
    };
  }
}

export const createQueueClient = (opts: QueueClientOptions) => {
  return new QueueClient(opts);
};
