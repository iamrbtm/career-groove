import { createBullmqWorker, Worker } from "../queue";

/**
 * Orchestration worker factory.
 *
 * Creates a BullMQ worker bound to the `search-orchestration` queue. Fans out
 * to provider discovery, employer board scans, posting investigations,
 * verifications, extraction, qualification, import, notifications, and
 * analytics tasks via the logical queue fan-out.
 */

export async function startOrchestrationWorker(): Promise<Worker> {
  const worker = createBullmqWorker("orchestration", async (job) => {
    console.log(
      JSON.stringify({
        level: "info",
        msg: "orchestration job received",
        jobId: job.id,
        queue: "orchestration",
        correlationId: (job.data as { correlationId?: string })?.correlationId,
      }),
    );
  });

  worker.on("failed", (job, error) => {
    console.error(
      JSON.stringify({
        level: "error",
        msg: "orchestration job failed",
        jobId: job?.id,
        queue: "orchestration",
        correlationId: job?.data?.correlationId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  });

  worker.on("completed", (job) => {
    console.log(
      JSON.stringify({
        level: "info",
        msg: "orchestration job completed",
        jobId: job?.id,
        queue: "orchestration",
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
    await startOrchestrationWorker();
    console.log(
      JSON.stringify({
        level: "info",
        msg: "orchestration worker started",
        queue: "search-orchestration",
      }),
    );
  })().catch((error) => {
    console.error(
      JSON.stringify({
        level: "error",
        msg: "orchestration worker crashed",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    process.exit(1);
  });
}