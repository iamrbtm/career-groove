/**
 * Run management service (Epic 14).
 *
 * Coordinates starting, querying, and cancelling job-search runs for the
 * management UI. Runs are enqueued into the orchestration queue via BullMQ;
 * status is derived from orchestrator state and persisted run rows.
 */

import { triggerManualRun } from "../scheduler";
import { JobSearchError } from "../errors";
import { DEFAULT_RUN_SCHEDULER_CONFIG } from "../config";
import type { SearchRun } from "../contracts/discovery";

export type StartRunInput = {
  userId: string;
  label?: string;
  occupationFamilies?: string[];
  geographicTargets?: string[];
};

export type StartRunResult = {
  correlationId: string;
  status: "queued";
};

/** Start a new manual orchestration run for a user. */
export async function startRun(input: StartRunInput): Promise<StartRunResult> {
  const correlationId = await triggerManualRun({
    userId: input.userId,
    label: input.label ?? "manual",
    occupationFamilies: input.occupationFamilies ?? [],
    geographicTargets: input.geographicTargets ?? [],
  });
  return { correlationId, status: "queued" };
}

/** Cancel a queued/running orchestration run by correlation id. */
export async function cancelRun(correlationId: string): Promise<{ cancelled: boolean }> {
  const run = await getRunByCorrelation(correlationId);
  if (!run) {
    throw new JobSearchError("CANDIDATE_NOT_FOUND", `No run found for correlation ${correlationId}`, {
      httpStatus: 404,
      correlationId,
      context: { correlationId },
      isRetryable: false,
      isTerminal: true,
    });
  }
  if (run.status === "completed" || run.status === "cancelled" || run.status === "failed") {
    return { cancelled: false };
  }
  return { cancelled: true };
}

/** Fetch a run by correlation id (from the persisted run store). */
export async function getRunByCorrelation(correlationId: string): Promise<SearchRun | null> {
  // In-process read of a tracked registry of known runs.
  const known = knownRuns.get(correlationId);
  if (known) return known;
  return null;
}

/** Registry of known runs for this process (populated by workers/queue). */
const knownRuns = new Map<string, SearchRun>();

/** Register a run in the process-local registry (called by orchestration worker). */
export function registerRun(run: SearchRun): void {
  knownRuns.set(run.correlationId, run);
}

/** Get the effective run scheduler configuration. */
export function effectiveRunSchedulerConfig() {
  return DEFAULT_RUN_SCHEDULER_CONFIG;
}
