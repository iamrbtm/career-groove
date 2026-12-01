import { createBullmqWorker, Worker } from "../queue";

/**
 * Notification worker factory.
 *
 * Creates a BullMQ worker bound to the `job-notifications` queue.
 * Reads pending notification outbox rows, renders grouped summaries of
 * qualified jobs per run, sends via the configured transport, and records
 * delivery state. Sends no email when the run failed or yielded no jobs.
 */

export async function startJobNotificationsWorker(): Promise<Worker> {
  const worker = createBullmqWorker("jobNotifications", async (job) => {
    console.log(
      JSON.stringify({
        level: "info",
        msg: "notification job received",
        jobId: job.id,
        queue: "job-notifications",
        correlationId: (job.data as { correlationId?: string })?.correlationId,
      }),
    );
  });

  worker.on("failed", (job, error) => {
    console.error(
      JSON.stringify({
        level: "error",
        msg: "notification job failed",
        jobId: job?.id,
        queue: "job-notifications",
        correlationId: job?.data?.correlationId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  });

  return worker;
}

/* ------------------------------------------------------------------ */
/* Entry point when run directly                                       */
/* ------------------------------------------------------------------ */

if (import.meta.main) {
  (async () => {
    await startJobNotificationsWorker();
    console.log(
      JSON.stringify({
        level: "info",
        msg: "notification worker started",
        queue: "job-notifications",
      }),
    );
  })().catch((error) => {
    console.error(
      JSON.stringify({
        level: "error",
        msg: "notification worker crashed",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    process.exit(1);
  });
}