import { startOrchestrationWorker } from "./orchestration";
import { startProviderDiscoveryWorker } from "./discovery";
import { startPostingVerificationWorker } from "./verification";
import { startJobNotificationsWorker } from "./notifications";

export { startOrchestrationWorker } from "./orchestration";
export { startProviderDiscoveryWorker } from "./discovery";
export { startPostingVerificationWorker } from "./verification";
export { startJobNotificationsWorker } from "./notifications";
export * from "../queue";
export * from "../scheduler";

if (import.meta.main) {
  (async () => {
    await startOrchestrationWorker();
    await startProviderDiscoveryWorker();
    await startPostingVerificationWorker();
    await startJobNotificationsWorker();
    console.log(
      JSON.stringify({
        level: "info",
        msg: "combined job-search workers started",
        queue: "search-orchestration",
      }),
    );
  })().catch((error) => {
    console.error(
      JSON.stringify({
        level: "error",
        msg: "combined job-search workers crashed",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    process.exit(1);
  });
}