/**
 * Resolve endpoint.
 *
 * The user has reviewed a capture that fell below the auto-import threshold.
 * action: "import"  -> create an application from the capture
 * action: "skip"    -> mark as skipped for future dedupe
 */
import { json, error } from "@sveltejs/kit";
import { db } from "#lib/server/db";
import { jobDiscoveries, applications } from "#lib/server/db/schema";
import { eq, and } from "drizzle-orm";
import { createApplication } from "#lib/server/applications";
import type { ApplicationInput } from "#lib/server/applications";

export async function POST({ locals, request, params }) {
  const user = locals.user;
  if (!user) error(401, "Sign in to resolve a capture.");

  const { action } = (await request.json()) as { action: "import" | "skip" };
  if (!action || !["import", "skip"].includes(action)) {
    error(400, "action must be 'import' or 'skip'");
  }

  const captureId = params.id;
  const [capture] = await db
    .select()
    .from(jobDiscoveries)
    .where(and(eq(jobDiscoveries.id, captureId), eq(jobDiscoveries.userId, user.id)))
    .limit(1);

  if (!capture) error(404, "Capture not found.");

  if (action === "skip") {
    await db
      .update(jobDiscoveries)
      .set({ status: "skipped" })
      .where(eq(jobDiscoveries.id, captureId));
    return json({ skipped: true });
  }

  // Import as an application
  const metadata = (capture.metadata ?? {}) as Record<string, unknown>;
  const postingFacts = (metadata.postingFacts ?? {}) as Record<string, unknown>;

  const input: ApplicationInput = {
    company: capture.company,
    title: capture.title,
    location: capture.location ?? undefined,
    jobDescription: capture.description ?? undefined,
    status: "preparing",
    sourceUrl: capture.sourceUrl ?? undefined,
    source: capture.source ?? undefined,
    metadata: {
      capturedFrom: "extension",
      captureId: capture.id,
      matchScore: capture.fitScore,
      matchBand: capture.fitBand,
      matchVersion: metadata.matchVersion,
      postingFacts,
    },
  };

  const application = await createApplication(user.id, input);

  // Link the capture to the application
  await db
    .update(jobDiscoveries)
    .set({ status: "accepted", applicationId: application.id })
    .where(eq(jobDiscoveries.id, captureId));

  return json({ imported: true, applicationId: application.id });
}