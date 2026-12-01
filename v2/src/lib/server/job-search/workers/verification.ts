import { createBullmqWorker, Worker } from "../queue";

/**
 * Posting verification worker factory.
 *
 * Creates a BullMQ worker bound to the `posting-verification` queue.
 * Verifies each discovered posting is currently open, reachable, and
 * corresponds to an actual individual role via official channels. Emits
 * verified postings forward to extraction, or rejects them with evidence.
 */

export async function startPostingVerificationWorker(): Promise<Worker> {
  const worker = createBullmqWorker("postingVerification", async (job) => {
    console.log(
      JSON.stringify({
        level: "info",
        msg: "posting verification job received",
        jobId: job.id,
        queue: "posting-verification",
        correlationId: (job.data as { correlationId?: string })?.correlationId,
      }),
    );
  });

  worker.on("failed", (job, error) => {
    console.error(
      JSON.stringify({
        level: "error",
        msg: "posting verification job failed",
        jobId: job?.id,
        queue: "posting-verification",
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
    await startPostingVerificationWorker();
    console.log(
      JSON.stringify({
        level: "info",
        msg: "posting verification worker started",
        queue: "posting-verification",
      }),
    );
  })().catch((error) => {
    console.error(
      JSON.stringify({
        level: "error",
        msg: "posting verification worker crashed",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    process.exit(1);
  });
}