import { Queue, Worker, Job } from "bullmq";
import { Redis } from "ioredis";

export { Worker };
export type { Job };

export const jobSearchRedisConfig = {
  host: process.env.REDIS_HOST ?? "localhost",
  port: parseInt(process.env.REDIS_PORT ?? "6379", 10),
  maxRetriesPerRequest: null,
};

export const jobSearchRedisConnection = new Redis(jobSearchRedisConfig);

/* ------------------------------------------------------------------ */
/* Logical queue names                                                */
/* ------------------------------------------------------------------ */

export const QUEUE_NAMES = {
  orchestration: "search-orchestration",
  providerDiscovery: "search-provider-discovery",
  employerBoardScan: "employer-board-scan",
  postingInvestigation: "posting-investigation",
  postingVerification: "posting-verification",
  descriptionExtraction: "description-extraction",
  qualificationAssessment: "qualification-assessment",
  qualificationReview: "qualification-review",
  jobImport: "job-import",
  jobNotifications: "job-notifications",
  postingMaintenance: "posting-maintenance",
  searchAnalytics: "search-analytics",
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

/* ------------------------------------------------------------------ */
/* Queue instances                                                    */
/* ------------------------------------------------------------------ */

export function createJobSearchQueue<T extends Record<string, unknown> = Record<string, unknown>>(
  name: QueueName,
): Queue<T> {
  return new Queue<T>(name, {
    connection: jobSearchRedisConnection,
    defaultJobOptions: {
      attempts: 3,
      backoff: {
        type: "exponential",
        delay: 30000,
      },
      removeOnComplete: 1000,
      removeOnFail: 500,
    },
  });
}

export const orchestrationQueue = createJobSearchQueue(QUEUE_NAMES.orchestration);
export const providerDiscoveryQueue = createJobSearchQueue(QUEUE_NAMES.providerDiscovery);
export const employerBoardScanQueue = createJobSearchQueue(QUEUE_NAMES.employerBoardScan);
export const postingInvestigationQueue = createJobSearchQueue(QUEUE_NAMES.postingInvestigation);
export const postingVerificationQueue = createJobSearchQueue(QUEUE_NAMES.postingVerification);
export const descriptionExtractionQueue = createJobSearchQueue(QUEUE_NAMES.descriptionExtraction);
export const qualificationAssessmentQueue = createJobSearchQueue(QUEUE_NAMES.qualificationAssessment);
export const qualificationReviewQueue = createJobSearchQueue(QUEUE_NAMES.qualificationReview);
export const jobImportQueue = createJobSearchQueue(QUEUE_NAMES.jobImport);
export const jobNotificationsQueue = createJobSearchQueue(QUEUE_NAMES.jobNotifications);
export const postingMaintenanceQueue = createJobSearchQueue(QUEUE_NAMES.postingMaintenance);
export const searchAnalyticsQueue = createJobSearchQueue(QUEUE_NAMES.searchAnalytics);

export const allJobSearchQueues = [
  orchestrationQueue,
  providerDiscoveryQueue,
  employerBoardScanQueue,
  postingInvestigationQueue,
  postingVerificationQueue,
  descriptionExtractionQueue,
  qualificationAssessmentQueue,
  qualificationReviewQueue,
  jobImportQueue,
  jobNotificationsQueue,
  postingMaintenanceQueue,
  searchAnalyticsQueue,
];

/* ------------------------------------------------------------------ */
/* Worker factory                                                     */
/* ------------------------------------------------------------------ */

export type WorkerProcessor = (job: Job) => Promise<unknown>;

export function createBullmqWorker(
  name: string,
  processor: WorkerProcessor,
  options?: { concurrency?: number },
): Worker {
  return new Worker(name, processor, {
    connection: jobSearchRedisConnection,
    concurrency: options?.concurrency ?? 5,
  });
}

/* ------------------------------------------------------------------ */
/* Graceful shutdown helper                                           */
/* ------------------------------------------------------------------ */

export async function closeJobSearchQueues(): Promise<void> {
  await Promise.all(allJobSearchQueues.map((q) => q.close()));
  await jobSearchRedisConnection.quit();
}
