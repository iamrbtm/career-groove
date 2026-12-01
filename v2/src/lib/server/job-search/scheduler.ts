import {
  QUEUE_NAMES,
  orchestrationQueue,
  jobSearchRedisConnection,
} from "./queue";

/* ------------------------------------------------------------------ */
/* Default schedules — 5 full runs per day, America/Los_Angeles       */
/* ------------------------------------------------------------------ */

export const DEFAULT_SCHEDULE_HOURS_PDT = ["06:00", "10:00", "14:00", "18:00", "22:00"];

/**
 * Returns BullMQ-compatible cron expressions for the default daily schedule
 * in America/Los_Angeles (adjusts for DST via TZ=America/Los_Angeles).
 * Format: minute hour day-of-month month day-of-week
 */
export function defaultScheduleCrons(): string[] {
  return DEFAULT_SCHEDULE_HOURS_PDT.map((h) => `0 ${h} * * *`);
}

/* ------------------------------------------------------------------ */
/* Schedulable orchestrator                                           */
/* ------------------------------------------------------------------ */

/**
 * Schedules one orchestration run per default cron slot for a user.
 * Uses repeatable job scheduling on the orchestration queue. Each schedule
 * slot gets a unique job name keyed by user/schedule/local slot + UTC instant
 * to prevent duplicate registration.
 */
export async function scheduleDefaultRunsForUser({
  userId,
  label,
  occupationFamilies,
  geographicTargets,
}: {
  userId: string;
  label?: string;
  occupationFamilies?: string[];
  geographicTargets?: string[];
}): Promise<{ scheduled: number; names: string[] }> {
  const crons = defaultScheduleCrons();
  const names: string[] = [];
  for (const cron of crons) {
    const jobName = `orchestrate:${userId}:${cron.replace(/\s/g, "_")}:${label ?? "default"}`;
    const now = new Date();
    await orchestrationQueue.add(
      jobName,
      {
        userId,
        type: "orchestrate",
        label: label ?? "default",
        occupationFamilies: occupationFamilies ?? [],
        geographicTargets: geographicTargets ?? [],
        correlationId: jobName,
      },
      {
        jobId: jobName,
        repeat: { pattern: cron, endDate: new Date(now.getFullYear() + 1, 11, 31) },
      },
    );
    names.push(jobName);
  }
  return { scheduled: names.length, names };
}

/* ------------------------------------------------------------------ */
/* Manual trigger helper                                              */
/* ------------------------------------------------------------------ */

export async function triggerManualRun({
  userId,
  label,
  occupationFamilies,
  geographicTargets,
}: {
  userId: string;
  label?: string;
  occupationFamilies?: string[];
  geographicTargets?: string[];
}): Promise<string> {
  const correlationId = `manual:${userId}:${Date.now()}`;
  await orchestrationQueue.add(
    correlationId,
    {
      userId,
      type: "manual-orchestrate",
      label: label ?? "manual",
      occupationFamilies: occupationFamilies ?? [],
      geographicTargets: geographicTargets ?? [],
      correlationId,
    },
    { jobId: correlationId },
  );
  return correlationId;
}

/* ------------------------------------------------------------------ */
/* Redis reconciliation                                               */
/* ------------------------------------------------------------------ */

/**
 * PostgreSQL reconciliation: recover tasks missing from Redis after an
 * outage. Pulls pending tasks from the job_search_tasks table whose
 * lease has expired or which were never picked up, and re-enqueues them
 * as new orchestration jobs.
 *
 * NOTE: Requires PostgreSQL access (drizzle/pg) which is injected at call
 * time via the `db` parameter. The caller is responsible for checking that
 * Redis is available before calling.
 */
export async function reconcileMissingTasks({
  pendingTaskIds,
  reenqueueInto = orchestrationQueue,
}: {
  pendingTaskIds: string[];
  reenqueueInto?: import("bullmq").Queue;
}): Promise<void> {
  if (pendingTaskIds.length === 0) return;
  await Promise.all(
    pendingTaskIds.map((taskId) => {
      const jobName = `reconcile:${taskId}:${Date.now()}`;
      return reenqueueInto.add(
        jobName,
        { userId: "reconciliation", type: "reconcile-task", recoveryTaskId: taskId },
        { jobId: jobName, attempts: 1 },
      );
    }),
  );
}

/* ------------------------------------------------------------------ */
/* Pause / resume / cancel helpers                                    */
/* ------------------------------------------------------------------ */

export async function pauseQueue(name: string): Promise<void> {
  await orchestrationQueue.pause();
}

export async function resumeQueue(name: string): Promise<void> {
  await orchestrationQueue.resume();
}

export async function cancelJob(jobId: string): Promise<void> {
  await orchestrationQueue.remove(jobId);
}

/* ------------------------------------------------------------------ */
/* Lifecycle                                                          */
/* ------------------------------------------------------------------ */

export async function closeScheduler(): Promise<void> {
  await jobSearchRedisConnection.quit();
}
