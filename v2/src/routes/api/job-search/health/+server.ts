import { json } from "@sveltejs/kit";
import { deploymentHealthCheck, type DeploymentStatus } from "#lib/server/job-search/deployment";

export async function GET() {
  const result = await deploymentHealthCheck();
  const status = result.status === "error" ? 503 : 200;
  return json(result, { status });
}
