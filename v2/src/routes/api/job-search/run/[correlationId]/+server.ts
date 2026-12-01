/**
 * Job-search run detail API (Epic 14).
 *
 * GET /api/job-search/run/[correlationId] — fetch run details
 */

import { json, error } from "@sveltejs/kit";
import { getRunByCorrelation, registerRun } from "#lib/server/job-search/run-management";
import type { SearchRun } from "#lib/server/job-search/contracts/discovery";

export async function GET({ params }: { params: { correlationId: string } }) {
  const run = await getRunByCorrelation(params.correlationId);
  if (!run) error(404, `No job-search run found for correlation ${params.correlationId}`);
  return json(run);
}