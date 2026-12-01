import { createBullmqWorker, Worker } from "../queue";

/**
 * Provider discovery worker factory.
 *
 * Creates a BullMQ worker bound to the `search-provider-discovery` queue.
 * Executes search queries against configured providers and emits raw
 * candidate discoveries into the pipeline.
 */

export async function startProviderDiscoveryWorker(): Promise<Worker> {
  const worker = createBullmqWorker("providerDiscovery", async (job) => {
    console.log(
      JSON.stringify({
        level: "info",
        msg: "provider discovery job received",
        jobId: job.id,
        queue: "search-provider-discovery",
        correlationId: (job.data as { correlationId?: string })?.correlationId,
      }),
    );
  });

  worker.on("failed", (job, error) => {
    console.error(
      JSON.stringify({
        level: "error",
        msg: "provider discovery job failed",
        jobId: job?.id,
        queue: "search-provider-discovery",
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
    await startProviderDiscoveryWorker();
    console.log(
      JSON.stringify({
        level: "info",
        msg: "provider discovery worker started",
        queue: "search-provider-discovery",
      }),
    );
  })().catch((error) => {
    console.error(
      JSON.stringify({
        level: "error",
        msg: "provider discovery worker crashed",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    process.exit(1);
  });
}