/**
 * Opportunity Search engine (v2 port of the v1 feature).
 *
 * Flow: fetch 5 hardcoded sources → merge → dedupe (fingerprint + normalized
 * URL) → rank every candidate with the same fit algorithm used across
 * CareerGroove (ported verbatim from v1's computeScore) → drop anything
 * already tracked or previously offered → offer the top 20.
 *
 * Every job ever offered is remembered in `job_discoveries`, so accepted
 * roles never resurface regardless of which source produced them.
 */
import { and, eq, inArray } from "drizzle-orm";
import { db } from "./db";
import {
  applicationEvents,
  applications,
  contacts,
  documents,
  jobDiscoveries,
  jobs as jobsTable,
  profiles,
  skills as skillsTable,
} from "./db/schema";
import { createApplication } from "./applications";
import {
  fetchRealListings,
  makeFingerprint,
  normalizeUrl,
  type JobListing,
} from "./job-sources";

export const SEARCH_LIMIT = 20;

export type DiscoveredOpportunity = {
  id: string;
  title: string;
  company: string;
  location: string | null;
  workMode: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string;
  sourceUrl: string | null;
  source: string | null;
  summary: string;
  fit: number;
  label: string;
  matchedSkills: string[];
};

/* ------------------------------------------------------------------ */
/* Tracker context (what the fit score matches against)                 */
/* ------------------------------------------------------------------ */

export type TrackerScoreContext = {
  profile: { name: string | null; phone: string | null };
  preferences: {
    desiredTitles: string[];
    workModes: string[];
    salaryTarget: number | null;
    locationPreference: string | null;
    industries: string[];
    values: string[];
    redFlags: string[];
    defaultFollowUpDays: number;
  };
  skills: string[];
  jobs: Array<{ title: string | null; company: string | null }>;
  contacts: Array<{ name: string; company: string | null }>;
  linkedDocuments: number;
};

export async function loadTrackerContext(userId: string): Promise<TrackerScoreContext> {
  const [profileRow, skillRows, jobRows, contactRows, docRows] = await Promise.all([
    db
      .select({
        name: profiles.name,
        phone: profiles.phone,
        desiredTitles: profiles.desiredTitles,
        workModes: profiles.workModes,
        salaryTarget: profiles.salaryTarget,
        locationPreference: profiles.locationPreference,
        industries: profiles.industries,
      })
      .from(profiles)
      .where(eq(profiles.userId, userId))
      .limit(1),
    db.select({ name: skillsTable.name }).from(skillsTable).where(eq(skillsTable.userId, userId)),
    db
      .select({ title: jobsTable.title, company: jobsTable.company })
      .from(jobsTable)
      .where(eq(jobsTable.userId, userId))
      .limit(8),
    db
      .select({ name: contacts.name, company: contacts.company })
      .from(contacts)
      .where(eq(contacts.userId, userId)),
    db.select({ id: documents.id }).from(documents).where(eq(documents.userId, userId)),
  ]);

  const profile = profileRow[0];
  return {
    profile: { name: profile?.name ?? null, phone: profile?.phone ?? null },
    preferences: {
      desiredTitles: profile?.desiredTitles ?? [],
      workModes: profile?.workModes ?? [],
      salaryTarget: profile?.salaryTarget ?? null,
      locationPreference: profile?.locationPreference ?? null,
      industries: profile?.industries ?? [],
      values: [],
      redFlags: [],
      defaultFollowUpDays: 7,
    },
    skills: skillRows.map((row) => row.name),
    jobs: jobRows,
    contacts: contactRows,
    linkedDocuments: docRows.length,
  };
}

/* ------------------------------------------------------------------ */
/* Fit scoring — ported verbatim from v1 lib/tracker-studio.ts          */
/* ------------------------------------------------------------------ */

const tokenSplit = /[^a-z0-9+#./-]+/i;
const suspiciousTerms = [
  "urgent hiring",
  "easy money",
  "commission only",
  "1099 only",
  "unpaid",
  "crypto",
  "telegram",
  "whatsapp",
];

function clamp(value: number, min = 0, max = 100) {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function normalizeText(value: string | null | undefined) {
  return (value ?? "").toLowerCase();
}

function tokenize(value: string | null | undefined) {
  return normalizeText(value)
    .split(tokenSplit)
    .map((part) => part.trim())
    .filter((part) => part.length >= 3);
}

function unique<T>(values: T[]) {
  return Array.from(new Set(values));
}

function daysBetween(left: Date, right: Date) {
  return Math.round((left.getTime() - right.getTime()) / 86400000);
}

type ScoreLabel = "apply_first" | "research_before_applying" | "remix_resume_first" | "network_first" | "stretch_role" | "low_signal_lead" | "probably_skip";

function scoreLabelToLabel(label: string): ScoreLabel {
  switch (label) {
    case "apply_first":
      return "apply_first";
    case "network_first":
      return "network_first";
    case "remix_resume_first":
    case "stretch_role":
      return "stretch_role";
    case "low_signal_lead":
    case "follow_up_now":
    case "prep_mode":
      return "low_signal_lead";
    case "probably_skip":
      return "probably_skip";
    default:
      return "research_before_applying";
  }
}

function scoreLabelToAction(label: string): string {
  switch (label) {
    case "apply_first":
      return "apply_now";
    case "network_first":
      return "reach_out";
    case "remix_resume_first":
      return "remix_resume";
    case "stretch_role":
      return "research_first";
    case "low_signal_lead":
      return "keep_watching";
    case "probably_skip":
      return "skip";
    default:
      return "research_first";
  }
}

function scoreLabelReason(label: string): string {
  switch (label) {
    case "apply_first":
      return "This role looks worth attention now.";
    case "research_before_applying":
      return "Learn one concrete thing before spending document time.";
    case "remix_resume_first":
      return "Tune your resume toward this role before applying.";
    case "network_first":
      return "A person may improve the odds here.";
    case "stretch_role":
      return "Close the biggest evidence gap before you spend more effort.";
    case "low_signal_lead":
      return "Get more signal before committing your energy.";
    case "probably_skip":
      return "This may not repay the attention it asks for.";
    default:
      return "Choose the next step that feels most realistic today.";
  }
}

type ScoreRow = {
  title: string;
  company: string;
  location: string | null;
  workMode: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  description: string;
  notes: string | null;
  sourceUrl: string | null;
  createdAt: Date;
};

export type ScoreResult = {
  fit: number;
  readiness: number;
  desire: number;
  leverage: number;
  risk: number;
  timing: number;
  label: ScoreLabel;
  reason: string;
  /** What the role matches in the user's saved skills, titles, salary target and contacts. */
  reasons: string[];
  /** What is missing — the gaps between the posting and the user's profile. */
  gaps: string[];
  nextAction: string;
  nextActionReason: string;
  matchedSkills: string[];
};

export function computeScore(row: ScoreRow, context: TrackerScoreContext): ScoreResult {
  const now = new Date();
  const description = normalizeText(row.description);
  const title = normalizeText(row.title);
  const company = normalizeText(row.company);
  const location = normalizeText(row.location);
  const notes = normalizeText(row.notes);
  const applicationTokens = unique([
    ...tokenize(row.title),
    ...tokenize(row.description),
    ...tokenize(row.notes),
  ]);
  const skillMatches = context.skills.filter((skill) => {
    const normalized = normalizeText(skill);
    if (applicationTokens.includes(normalized)) return true;
    const tokens = tokenize(skill);
    return tokens.length > 1 && tokens.every((t) => applicationTokens.includes(t));
  });
  const preferredTitleMatches = context.preferences.desiredTitles.filter((preferred) => {
    const tokens = tokenize(preferred);
    return tokens.length > 0 && tokens.every((token) => title.includes(token));
  });
  const jobTitleMatches = context.jobs.filter((job) =>
    tokenize(job.title ?? "").some((token) => title.includes(token)),
  );
  const companyContacts = context.contacts.filter(
    (contact) => normalizeText(contact.company) === company,
  );
  const referralHints = ["referral", "recruiter", "hiring manager", "alumni", "network"];
  const hasReferralHint = referralHints.some((hint) => description.includes(hint) || notes.includes(hint));
  const wantsWorkMode = context.preferences.workModes.length > 0;
  const workModeMatch =
    wantsWorkMode && row.workMode ? context.preferences.workModes.includes(row.workMode) : false;
  const locationMatch = context.preferences.locationPreference
    ? location.includes(normalizeText(context.preferences.locationPreference))
    : false;
  const salaryTarget = context.preferences.salaryTarget ?? null;
  const salaryMeetsTarget =
    salaryTarget !== null ? (row.salaryMax ?? row.salaryMin ?? 0) >= salaryTarget : null;
  const createdAt = new Date(row.createdAt);

  let fit = 30;
  fit += Math.min(skillMatches.length, 6) * 8;
  fit += Math.min(preferredTitleMatches.length, 2) * 14;
  fit += Math.min(jobTitleMatches.length, 2) * 10;
  if (description.includes("years") || description.includes("experience")) fit += 5;
  if (description.length < 180) fit -= 12;

  let readiness = 25;
  if (context.jobs.length > 0) readiness += 20;
  if (context.skills.length > 0) readiness += 12;
  if (context.profile.name) readiness += 8;
  if (context.profile.phone) readiness += 8;
  if (context.linkedDocuments > 0) readiness += 10;
  if (row.sourceUrl) readiness += 5;
  if (row.notes) readiness += 4;
  // Candidate listings are unsaved, untracked leads by definition.

  let desire = 40;
  if (preferredTitleMatches.length > 0) desire += 20;
  if (workModeMatch) desire += 12;
  if (locationMatch) desire += 10;
  if (salaryMeetsTarget === true) desire += 14;
  if (salaryMeetsTarget === false) desire -= 12;
  for (const industry of context.preferences.industries) {
    if (description.includes(industry.toLowerCase()) || company.includes(industry.toLowerCase()))
      desire += 5;
  }
  for (const value of context.preferences.values) {
    if (description.includes(value.toLowerCase())) desire += 4;
  }

  let leverage = 18;
  leverage += Math.min(companyContacts.length, 2) * 18;
  if (hasReferralHint) leverage += 14;
  if (context.contacts.length >= 10) leverage += 6;
  if (context.jobs.some((job) => normalizeText(job.company) === company)) leverage += 12;

  let risk = 28;
  if (description.length < 180) risk += 22;
  if (!row.salaryMin && !row.salaryMax && salaryTarget !== null) risk += 8;
  if (salaryMeetsTarget === false) risk += 14;
  if (!workModeMatch && wantsWorkMode && row.workMode) risk += 7;
  if (skillMatches.length === 0) risk += 14;
  if (context.preferences.redFlags.some((flag) => description.includes(flag.toLowerCase())))
    risk += 15;
  if (suspiciousTerms.some((term) => description.includes(term))) risk += 20;

  let timing = 45;
  const ageDays = Math.max(0, daysBetween(now, createdAt));
  if (ageDays <= 3) timing += 15;
  if (ageDays >= 21) timing -= 18;

  fit = clamp(fit);
  readiness = clamp(readiness);
  desire = clamp(desire);
  leverage = clamp(leverage);
  risk = clamp(risk);
  timing = clamp(timing);

  const reasons: string[] = [];
  const gaps: string[] = [];
  if (skillMatches.length > 0)
    reasons.push(
      `Matched ${Math.min(skillMatches.length, 6)} saved skill${skillMatches.length === 1 ? "" : "s"} from your Journey.`,
    );
  if (preferredTitleMatches.length > 0)
    reasons.push("The title lines up with roles you said you want.");
  if (companyContacts.length > 0)
    reasons.push(`You already know ${companyContacts[0].name} at this company.`);
  if (workModeMatch) reasons.push("The work mode fits your saved preference.");
  if (salaryMeetsTarget === true) reasons.push("The pay range clears your current target.");

  if (skillMatches.length === 0)
    gaps.push("No saved skill evidence matched this description yet.");
  if (context.jobs.length === 0)
    gaps.push("Add one work chapter so tailoring has stronger material.");
  if (description.length < 180)
    gaps.push("The posting is thin, so it needs more research before document work.");
  if (salaryMeetsTarget === false) gaps.push("The posted pay looks below your target.");
  if (!companyContacts.length && hasReferralHint)
    gaps.push("The posting hints that outreach could matter, but no linked contact is saved.");

  let label = "research_before_applying";
  if (companyContacts.length > 0 || (hasReferralHint && leverage >= 45)) {
    label = "network_first";
  } else if (fit >= 70 && readiness >= 65 && risk <= 45) {
    label = "apply_first";
  } else if (fit >= 60 && readiness < 65) {
    label = "remix_resume_first";
  } else if (fit >= 52 && risk >= 55) {
    label = "stretch_role";
  } else if (description.length < 180 || risk >= 60) {
    label = "low_signal_lead";
  }

  const finalLabel = scoreLabelToLabel(label);
  return {
    fit,
    readiness,
    desire,
    leverage,
    risk,
    timing,
    label: finalLabel,
    reason: scoreLabelReason(label),
    reasons: reasons.slice(0, 6),
    gaps: Array.from(new Set(gaps)).slice(0, 6),
    nextAction: scoreLabelToAction(label),
    nextActionReason: scoreLabelReason(label),
    matchedSkills: skillMatches.slice(0, 8),
  };
}

/* ------------------------------------------------------------------ */
/* Listing helpers                                                      */
/* ------------------------------------------------------------------ */

function inferListingWorkMode(listing: JobListing): string {
  const text = `${listing.title} ${listing.location || ""}`.toLowerCase();
  if (text.includes("hybrid")) return "hybrid";
  if (text.includes("on-site") || text.includes("onsite") || text.includes("in office"))
    return "onsite";
  if (text.includes("flexible")) return "flexible";
  return "remote";
}

const TOKEN_SPLIT = /[^a-z0-9+#./-]+/i;

function tokenizeFast(value: string): string[] {
  return (value || "")
    .toLowerCase()
    .split(TOKEN_SPLIT)
    .map((token) => token.trim())
    .filter((token) => token.length >= 3);
}

export function listingRelevance(
  listing: JobListing,
  context: TrackerScoreContext,
): { keep: boolean } {
  const desiredTitles = [
    ...context.preferences.desiredTitles,
    ...context.jobs.map((job) => job.title ?? "").filter(Boolean),
  ];
  const titleTokens = new Set(tokenizeFast(listing.title));
  let bestOverlap = 0;
  for (const desired of desiredTitles) {
    const tokens = tokenizeFast(desired);
    if (!tokens.length) continue;
    const matched = tokens.filter((token) => titleTokens.has(token)).length / tokens.length;
    if (matched > bestOverlap) bestOverlap = matched;
  }
  const vocab = new Set(
    desiredTitles.flatMap((title) => tokenizeFast(title)).filter((token) => token.length >= 4),
  );
  const titleHasTerm = [...titleTokens].some((token) => vocab.has(token));
  const fullText = `${listing.title} ${listing.description}`.toLowerCase();
  const skillHits = context.skills.filter((skill) => {
    const normalized = skill.toLowerCase();
    if (fullText.includes(normalized)) return true;
    const tokens = tokenizeFast(skill);
    return tokens.length > 1 && tokens.every((token) => fullText.includes(token));
  }).length;
  const keep = bestOverlap >= 0.5 || (titleHasTerm && skillHits >= 1);
  return { keep };
}

export function listingToScoreRow(listing: JobListing): ScoreRow {
  return {
    title: listing.title,
    company: listing.company,
    location: listing.location,
    workMode: inferListingWorkMode(listing),
    salaryMin: listing.salaryMin,
    salaryMax: listing.salaryMax,
    description: listing.description,
    notes: null,
    sourceUrl: listing.sourceUrl,
    createdAt: listing.datePosted ? new Date(listing.datePosted) : new Date(),
  };
}

/* ------------------------------------------------------------------ */
/* Search + accept                                                      */
/* ------------------------------------------------------------------ */

async function loadSeen(userId: string) {
  const fingerprints = new Set<string>();
  const urls = new Set<string>();
  const [appRows, discoveryRows] = await Promise.all([
    db
      .select({ title: applications.title, company: applications.company, sourceUrl: applications.sourceUrl })
      .from(applications)
      .where(eq(applications.userId, userId)),
    db
      .select({ fingerprint: jobDiscoveries.fingerprint, sourceUrl: jobDiscoveries.sourceUrl })
      .from(jobDiscoveries)
      .where(eq(jobDiscoveries.userId, userId)),
  ]);
  for (const row of appRows) {
    fingerprints.add(makeFingerprint(row.title, row.company));
    const url = normalizeUrl(row.sourceUrl);
    if (url) urls.add(url);
  }
  for (const row of discoveryRows) {
    fingerprints.add(row.fingerprint);
    const url = normalizeUrl(row.sourceUrl);
    if (url) urls.add(url);
  }
  return { fingerprints, urls };
}

export type SearchOutcome = {
  opportunities: DiscoveredOpportunity[];
  totalListings: number;
  skippedCount: number;
};

export async function searchOpportunities(userId: string): Promise<SearchOutcome> {
  const context = await loadTrackerContext(userId);
  const titles = unique(
    [...context.preferences.desiredTitles, ...context.jobs.map((job) => job.title ?? "")]
      .map((title) => title.trim())
      .filter(Boolean),
  );

  const listings = await fetchRealListings({ titles, skills: context.skills });
  const totalListings = listings.length;

  let candidates = listings.filter((listing) => listingRelevance(listing, context).keep);
  if (!candidates.length) candidates = listings;

  // A fresh search retires anything previously offered that the user skipped.
  await db
    .update(jobDiscoveries)
    .set({ status: "dismissed", updatedAt: new Date() })
    .where(and(eq(jobDiscoveries.userId, userId), eq(jobDiscoveries.status, "reviewed")));

  const seen = await loadSeen(userId);

  // Score everything, drop the seen, keep the best.
  const scored = candidates
    .map((listing) => {
      const fingerprint = makeFingerprint(listing.title, listing.company);
      const url = normalizeUrl(listing.sourceUrl);
      const isSeen = seen.fingerprints.has(fingerprint) || (url.length > 0 && seen.urls.has(url));
      return isSeen
        ? null
        : {
            listing,
            fingerprint,
            url,
            score: computeScore(listingToScoreRow(listing), context),
          };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .sort((left, right) => right.score.fit - left.score.fit);

  const top = scored.slice(0, SEARCH_LIMIT);
  const opportunities: DiscoveredOpportunity[] = [];
  let skippedCount = scored.length - top.length;
  // Duplicates pruned within this batch on insert (unique user+fingerprint).
  const usedFingerprints = new Set<string>();
  const usedUrls = new Set<string>();

  for (const item of top) {
    if (usedFingerprints.has(item.fingerprint) || (item.url && usedUrls.has(item.url))) {
      skippedCount += 1;
      continue;
    }
    usedFingerprints.add(item.fingerprint);
    if (item.url) usedUrls.add(item.url);

    const workMode = inferListingWorkMode(item.listing);
    const [inserted] = await db
      .insert(jobDiscoveries)
      .values({
        userId,
        fingerprint: item.fingerprint,
        title: item.listing.title,
        company: item.listing.company,
        location: item.listing.location,
        workMode,
        salaryMin: item.listing.salaryMin,
        salaryMax: item.listing.salaryMax,
        salaryCurrency: item.listing.salaryCurrency,
        sourceUrl: item.listing.sourceUrl,
        source: item.listing.source,
        summary: item.listing.description.slice(0, 5000) || item.listing.title,
        fit: item.score.fit,
        status: "reviewed",
        metadata: {
          label: item.score.label,
          reason: item.score.reason,
          matchedSkills: item.score.matchedSkills,
        },
      })
      .onConflictDoUpdate({
        target: [jobDiscoveries.userId, jobDiscoveries.fingerprint],
        set: {
          workMode,
          salaryMin: item.listing.salaryMin,
          salaryMax: item.listing.salaryMax,
          salaryCurrency: item.listing.salaryCurrency,
          sourceUrl: item.listing.sourceUrl,
          summary: item.listing.description.slice(0, 5000) || item.listing.title,
          fit: item.score.fit,
          status: "reviewed",
          metadata: {
            label: item.score.label,
            reason: item.score.reason,
            matchedSkills: item.score.matchedSkills,
          },
          updatedAt: new Date(),
        },
      })
      .returning({ id: jobDiscoveries.id });

    seen.fingerprints.add(item.fingerprint);
    if (item.url) seen.urls.add(item.url);
    opportunities.push({
      id: inserted.id,
      title: item.listing.title,
      company: item.listing.company,
      location: item.listing.location,
      workMode,
      salaryMin: item.listing.salaryMin,
      salaryMax: item.listing.salaryMax,
      salaryCurrency: item.listing.salaryCurrency,
      sourceUrl: item.listing.sourceUrl,
      source: item.listing.source,
      summary: item.listing.description.slice(0, 280) || item.listing.title,
      fit: item.score.fit,
      label: item.score.label,
      matchedSkills: item.score.matchedSkills,
    });
  }

  opportunities.sort((left, right) => right.fit - left.fit);
  return { opportunities, totalListings, skippedCount };
}

export async function acceptOpportunities(
  userId: string,
  ids: string[],
): Promise<{ accepted: number; applications: Array<{ id: string; company: string; title: string }> }> {
  const wanted = [...new Set(ids)].filter(Boolean).slice(0, SEARCH_LIMIT);
  if (!wanted.length) return { accepted: 0, applications: [] };

  const discoveries = await db
    .select()
    .from(jobDiscoveries)
    .where(
      and(
        eq(jobDiscoveries.userId, userId),
        eq(jobDiscoveries.status, "reviewed"),
        inArray(jobDiscoveries.id, wanted),
      ),
    );

  const applications: Array<{ id: string; company: string; title: string }> = [];
  for (const discovery of discoveries) {
    const meta = (discovery.metadata ?? {}) as {
      label?: unknown;
      reason?: unknown;
      matchedSkills?: unknown;
    };
    const label = typeof meta.label === "string" ? meta.label : "research_before_applying";
    const reason = typeof meta.reason === "string" ? meta.reason : null;
    const matchedSkills = Array.isArray(meta.matchedSkills)
      ? meta.matchedSkills.filter((s): s is string => typeof s === "string")
      : [];

    const app = await createApplication(userId, {
      company: discovery.company,
      title: discovery.title,
      location: discovery.location,
      workMode: discovery.workMode,
      salaryMin: discovery.salaryMin,
      salaryMax: discovery.salaryMax,
      salaryCurrency: discovery.salaryCurrency,
      sourceUrl: discovery.sourceUrl,
      jobDescription: discovery.summary || null,
      stage: "lead",
      fitSummary: [
        `Fit ${discovery.fit}/100`,
        reason,
        matchedSkills.length ? `Skills: ${matchedSkills.join(", ")}` : null,
      ]
        .filter(Boolean)
        .join(" · "),
    });
    await db.insert(applicationEvents).values({
      userId,
      applicationId: app.id,
      eventType: "created",
      title: `Opportunity found via search`,
      body: reason ?? `Sourced from ${discovery.source ?? "an external board"}.`,
    });
    await db
      .update(jobDiscoveries)
      .set({ status: "accepted", applicationId: app.id, updatedAt: new Date() })
      .where(and(eq(jobDiscoveries.id, discovery.id), eq(jobDiscoveries.userId, userId)));
    applications.push({ id: app.id, company: discovery.company, title: discovery.title });
  }

  return { accepted: applications.length, applications };
}
