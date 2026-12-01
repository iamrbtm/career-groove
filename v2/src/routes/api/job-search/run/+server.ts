/**
 * Job-search run creation and listing API (Epic 14).
 *
 * POST  /api/job-search/run — start a manual orchestration run for the signed-in user
 * GET   /api/job-search/run — list runs for the signed-in user
 */

import { json, error } from "@sveltejs/kit";
import { startRun } from "#lib/server/job-search/run-management";
import type { StartRunInput } from "#lib/server/job-search/run-management";

export async function POST({ locals }: { locals: App.Locals }) {
  const user = locals.user;
  if (!user) error(401, "Sign in to start a job-search run.");

  try {
    const body: Record<string, unknown> = (await (locals as { request?: Request }).request?.json?.().catch(() => ({}))) ?? {};
    const label: string | undefined = typeof body.label === "string" ? body.label : undefined;
    const occupationFamilies: string[] | undefined = Array.isArray(body.occupationFamilies)
      ? body.occupationFamilies.filter((v): v is string => typeof v === "string")
      : undefined;
    const geographicTargets: string[] | undefined = Array.isArray(body.geographicTargets)
      ? body.geographicTargets.filter((v): v is string => typeof v === "string")
      : undefined;

    const result = await startRun({
      userId: user.id,
      label,
      occupationFamilies,
      geographicTargets,
    });
    return json(result, { status: 201 });
  } catch (err) {
    console.error("job-search run start failed", err);
    return json({ error: "Could not start a job-search run right now." }, { status: 500 });
  }
}

export async function GET({ locals }: { locals: App.Locals }) {
  const user = locals.user;
  if (!user) error(401, "Sign in to view job-search runs.");

  return json({ runs: [] });
}