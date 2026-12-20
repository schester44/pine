import "@pine/observe/instrument";
import { exampleQueue } from "@pine/queues";
import { queues } from "@pine/queues/queues";
import { logger } from "./lib/logger";
import { registerBankSyncJobs } from "./handlers/bank-sync";
import { handleExample } from "./handlers/example";

async function startWorker() {
  logger.info({ msg: "Starting worker..." });

  try {
    queues.setLogger(logger);
    await queues.start();

    await exampleQueue.work(handleExample);
    await registerBankSyncJobs();

    logger.info({ msg: "pg-boss queues started." });

    async function shutdown(signal: string) {
      logger.info({ msg: `Received ${signal}, shutting down gracefully...` });
      await queues.stop().catch(() => {});
      process.exit(0);
    }

    process.on("uncaughtException", async (error) => {
      logger.error({ msg: "Uncaught Exception", error });
      await queues.stop().catch(() => {});
      process.exit(1);
    });

    process.on("unhandledRejection", async (reason) => {
      logger.error({ msg: "Unhandled Rejection", reason });
      await queues.stop().catch(() => {});
      process.exit(1);
    });

    process.on("SIGTERM", () => shutdown("SIGTERM"));
    process.on("SIGINT", () => shutdown("SIGINT"));

    logger.info({ msg: "Worker started successfully." });
  } catch (error) {
    logger.error({ msg: "Error starting worker", error });
    process.exit(1);
  }
}

startWorker().catch((error) => {
  logger.error({ msg: "Fatal error starting worker", error });
  process.exit(1);
});
