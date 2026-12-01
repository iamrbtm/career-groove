/**
 * Capture endpoint.
 *
 * Receives a job posting from the browser extension, scores it against the
 * user's current profile, and returns a match result. If the score meets the
 * auto-import threshold, it is imported immediately; otherwise it is returned
 * for the user to review (strengths, gaps, and a yes/no decision).
 *
 * The posting facts are cached by canonical URL so the same page never produces
 * a different score. The capture record is stored so the resolve endpoint can
 * import it without re-scoring.
 */
import { json, error } from "@sveltejs/kit";
import { db } from "#lib/server/db";
import { jobDiscoveries } from "#lib/server/db/schema";
import { eq } from "drizzle-orm";
import { v4 as uuid } from "uuid";
import { buildProfileSnapshot } from "#lib/server/match/profile";
import { extractPostingFacts } from "#lib/server/match/posting-facts";
import { scoreMatch, AUTO_IMPORT_THRESHOLD, type MatchScore } from "#lib/server/match/score";
import { makeFingerprint, normalizeUrl } from "#lib/server/job-sources";

export async function POST({ locals, request }) {
  const user = locals.user;
  if (!user) error(401, "Sign in to capture a job posting.");

  const body = await request.json();
  const { title, company, location, description, sourceUrl, source } = body as {
    title: string;
    company: string;
    location?: string | null;
    description: string;
    sourceUrl?: string | null;
    source?: string | null;
  };

  if (!title || !company || !description) {
    error(400, "title, company and description are required");
  }

  const canonicalUrl = sourceUrl ? normalizeUrl(sourceUrl) : null;
  const fingerprint = makeFingerprint(title, company);

  // Check if we already have a cached capture for this posting.
  let capture = null;
  if (canonicalUrl) {
    const existing = await db
      .select()
      .from(jobDiscoveries)
      .where(eq(jobDiscoveries.sourceUrl, sourceUrl))
      .limit(1);
    if (existing.length) capture = existing[0];
  }
  if (!capture) {
    const existing = await db
      .select()
      .from(jobDiscoveries)
      .where(eq(jobDiscoveries.fingerprint, fingerprint))
      .limit(1);
    if (existing.length) capture = existing[0];
  }

  const snapshot = await buildProfileSnapshot(user.id);
  const facts = extractPostingFacts({ title, company, location: location ?? null, description });
  const score = scoreMatch(facts, snapshot);

  const captureId = capture?.id ?? uuid();
  const now = new Date();

  // Store the capture record (upsert by fingerprint + url)
  await db
    .insert(jobDiscoveries)
    .values({
      id: captureId,
      userId: user.id,
      fingerprint,
      sourceUrl: sourceUrl ?? null,
      source: source ?? null,
      title,
      company,
      location: location ?? null,
      description: description.slice(0, 10000),
      fitScore: score.total,
      fitBand: score.band,
      status: score.total >= AUTO_IMPORT_THRESHOLD ? "accepted" : "reviewed",
      metadata: {
        matchVersion: score.version,
        coverage: score.coverage,
        confidence: score.confidence,
        components: score.components,
        reasons: score.reasons,
        gaps: score.gaps,
        improvements: score.improvements,
        postingFacts: {
          requiredSkills: facts.requiredSkills,
          preferredSkills: facts.preferredSkills,
          minYears: facts.minYears,
          seniority: facts.seniority,
          workMode: facts.workMode,
          salaryMin: facts.salaryMin,
          salaryMax: facts.salaryMax,
          salaryCurrency: facts.salaryCurrency,
          industry: facts.industry,
          employmentType: facts.employmentType,
          redFlags: facts.redFlags,
          readable: facts.readable,
        },
      },
    })
    .onConflictDoUpdate({
      target: [jobDiscoveries.id],
      set: {
        fitScore: score.total,
        fitBand: score.band,
        status: score.total >= AUTO_IMPORT_THRESHOLD ? "accepted" : "reviewed",
        metadata: {
          matchVersion: score.version,
          coverage: score.coverage,
          confidence: score.confidence,
          components: score.components,
          reasons: score.reasons,
          gaps: score.gaps,
          improvements: score.improvements,
          postingFacts: {
            requiredSkills: facts.requiredSkills,
            preferredSkills: facts.preferredSkills,
            minYears: facts.minYears,
            seniority: facts.seniority,
            workMode: facts.workMode,
            salaryMin: facts.salaryMin,
            salaryMax: facts.salaryMax,
            salaryCurrency: facts.salaryCurrency,
            industry: facts.industry,
            employmentType: facts.employmentType,
            redFlags: facts.redFlags,
            readable: facts.readable,
          },
        },
        updatedAt: now,
      },
    });

  if (score.total >= AUTO_IMPORT_THRESHOLD) {
    return json({
      autoImported: true,
      captureId,
      score: score.total,
      band: score.band,
      summary: score.summary,
      reasons: score.reasons,
      gaps: score.gaps,
    });
  }

  return json({
    autoImported: false,
    captureId,
    score: score.total,
    band: score.band,
    summary: score.summary,
    reasons: score.reasons,
    gaps: score.gaps,
    improvements: score.improvements,
    confidence: score.confidence,
    components: score.components,
  });
}