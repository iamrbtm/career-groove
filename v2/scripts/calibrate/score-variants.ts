/**
 * Score-variant simulator.
 *
 * Uses a cached target-lane corpus (see --refresh) and compares the current
 * fit score against candidate recalibrations, so the "auto-import above 80"
 * threshold can be set from measured alert rates instead of intuition.
 *
 * Usage:
 *   cd v2 && bun scripts/calibrate/score-variants.ts [--refresh]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { db } from "#lib/server/db";
import { user as userTable } from "#lib/server/db/schema";
import { makeFingerprint, normalizeUrl, type JobListing } from "#lib/server/job-sources";
import { computeScore, listingToScoreRow, loadTrackerContext } from "#lib/server/opportunity-search";

const CACHE = resolve("scripts/calibrate/.corpus.json");
const ADZUNA_APP_ID = process.env.ADZUNA_APP_ID ?? "827c5070";
const ADZUNA_APP_KEY = process.env.ADZUNA_APP_KEY ?? "f8d74345148d415e33fffa3bd2270ae1";
const QUERIES = [
  "application support specialist",
  "application support analyst",
  "implementation specialist",
  "customer support specialist",
  "technical support analyst",
  "SQL support analyst",
  "help desk analyst",
  "systems administrator",
  "office administrator",
  "accounts payable clerk",
  "customer service representative",
  "product support engineer",
];

type AdzunaRow = {
  title?: string;
  company?: { display_name?: string };
  location?: { display_name?: string };
  redirect_url?: string;
  description?: string;
  created?: string;
  salary_min?: number;
  salary_max?: number;
};

function clean(value: string | null | undefined, max = 4000) {
  return (value || "").replace(/\s+/g, " ").trim().slice(0, max);
}

async function refreshCorpus(): Promise<JobListing[]> {
  const listings: JobListing[] = [];
  const seen = new Set<string>();
  for (const query of QUERIES) {
    const url =
      `https://api.adzuna.com/v1/api/jobs/us/search/1` +
      `?app_id=${encodeURIComponent(ADZUNA_APP_ID)}&app_key=${encodeURIComponent(ADZUNA_APP_KEY)}` +
      `&results_per_page=30&sort_by=date&what=${encodeURIComponent(query)}`;
    const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!response.ok) continue;
    const body = (await response.json()) as { results?: AdzunaRow[] };
    for (const row of body.results ?? []) {
      const title = clean(row.title, 240);
      const company = clean(row.company?.display_name, 240);
      const link = row.redirect_url || "";
      if (!title || !company || !link) continue;
      const fingerprint = makeFingerprint(title, company);
      const urlKey = normalizeUrl(link);
      if (seen.has(fingerprint) || (urlKey && seen.has(urlKey))) continue;
      seen.add(fingerprint);
      if (urlKey) seen.add(urlKey);
      listings.push({
        title,
        company,
        location: clean(row.location?.display_name, 240) || null,
        salaryMin: typeof row.salary_min === "number" && row.salary_min > 0 ? Math.round(row.salary_min) : null,
        salaryMax: typeof row.salary_max === "number" && row.salary_max > 0 ? Math.round(row.salary_max) : null,
        salaryCurrency: "USD",
        sourceUrl: link,
        source: "adzuna.com",
        description: clean(row.description, 4000),
        datePosted: row.created || null,
      });
    }
  }
  writeFileSync(CACHE, JSON.stringify(listings, null, 2));
  console.log(`refreshed corpus: ${listings.length} postings -> ${CACHE}`);
  return listings;
}

function percentile(sorted: number[], p: number) {
  if (!sorted.length) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.round((p / 100) * (sorted.length - 1))));
  return sorted[index];
}

function report(name: string, fits: number[]) {
  const sorted = [...fits].sort((a, b) => a - b);
  const mean = sorted.reduce((a, b) => a + b, 0) / sorted.length;
  const at = (t: number) => ((sorted.filter((f) => f >= t).length / sorted.length) * 100).toFixed(1);
  console.log(
    `\n${name}\n  mean=${mean.toFixed(1)}  p25=${percentile(sorted, 25)}  p50=${percentile(sorted, 50)}  ` +
      `p75=${percentile(sorted, 75)}  p90=${percentile(sorted, 90)}  max=${sorted[sorted.length - 1]}`,
  );
  console.log(
    `  auto-import rate: @60 ${at(60)}%  @70 ${at(70)}%  @75 ${at(75)}%  @80 ${at(80)}%  @85 ${at(85)}%  @90 ${at(90)}%`,
  );
}

const TOKEN_SPLIT = /[^a-z0-9+#./-]+/i;
function tokens(value: string) {
  return value.toLowerCase().split(TOKEN_SPLIT).map((t) => t.trim()).filter((t) => t.length >= 3);
}

async function main() {
  const listings =
    process.argv.includes("--refresh") || !readFileSafe(CACHE)
      ? await refreshCorpus()
      : (JSON.parse(readFileSync(CACHE, "utf8")) as JobListing[]);
  console.log(`corpus: ${listings.length} postings\n`);

  const users = await db.select().from(userTable);
  const target = users.find((u) => u.email === process.env.BOOTSTRAP_ADMIN_EMAIL) ?? users[0];
  const context = await loadTrackerContext(target.id);
  const desiredTitles = context.preferences.desiredTitles;
  const desiredTokens = desiredTitles.flatMap((t) => tokens(t));
  const titleTokenSet = new Set(desiredTokens);

  const current = listings.map((l) => computeScore(listingToScoreRow(l), context).fit);
  report("CURRENT (shipped scoring)", current);

  // Variant 1 — partial title proximity + softened thin-posting penalty.
  const variant1 = listings.map((listing) => {
    const row = listingToScoreRow(listing);
    const base = computeScore(row, context);
    const titleTokens = tokens(listing.title);
    const overlap = titleTokens.filter((t) => titleTokenSet.has(t)).length;
    const familyHit = desiredTokens.some((t) => ["support", "analyst", "specialist", "administrator", "implementation", "clerk", "service"].includes(t));
    let score = base.fit;
    if (overlap >= 2) score += 14;
    if (familyHit) score += 6;
    if (base.fit <= 30 && overlap >= 1) score += 10;
    return Math.max(0, Math.min(100, score));
  });
  report("VARIANT 1 (partial title proximity + role family)", variant1);

  // Variant 2 — variant 1 + skill weighting + no skill-hit penalty for thin postings.
  const variant2 = listings.map((listing) => {
    const row = listingToScoreRow(listing);
    const base = computeScore(row, context);
    const titleTokens = tokens(listing.title);
    const overlap = titleTokens.filter((t) => titleTokenSet.has(t)).length;
    const familyHit = desiredTokens.some((t) => ["support", "analyst", "specialist", "administrator", "implementation", "clerk", "service"].includes(t));
    const description = listing.description.toLowerCase();
    const skillHits = context.skills.filter((skill) => {
      const normalized = skill.toLowerCase();
      if (description.includes(normalized)) return true;
      const parts = tokens(skill);
      return parts.length > 1 && parts.every((p) => description.includes(p));
    }).length;
    let score = 30;
    score += Math.min(skillHits, 8) * 5;
    if (overlap >= 3) score += 26;
    else if (overlap === 2) score += 18;
    else if (overlap === 1) score += 8;
    if (familyHit) score += 8;
    if (base.desire >= 40) score += 6;
    if (listing.salaryMax && context.preferences.salaryTarget && listing.salaryMax >= context.preferences.salaryTarget) score += 8;
    return Math.max(0, Math.min(100, score));
  });
  report("VARIANT 2 (rebalanced: skills + title proximity + family + salary)", variant2);

  console.log("\n=== VARIANT 2: SAMPLE SPREAD ===");
  const v2 = listings
    .map((listing, i) => ({
      title: listing.title,
      company: listing.company,
      fit: variant2[i],
      current: current[i],
    }))
    .sort((a, b) => b.fit - a.fit);
  console.log("top 8:");
  for (const item of v2.slice(0, 8)) {
    console.log(`  ${String(item.fit).padStart(3)} (was ${String(item.current).padStart(3)})  ${item.title} — ${item.company}`);
  }
  console.log("bottom 5:");
  for (const item of v2.slice(-5)) {
    console.log(`  ${String(item.fit).padStart(3)} (was ${String(item.current).padStart(3)})  ${item.title} — ${item.company}`);
  }

  await db.$client.end();
}

function readFileSafe(path: string) {
  try {
    readFileSync(path, "utf8");
    return true;
  } catch {
    return false;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
