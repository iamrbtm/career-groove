/**
 * Targeted fit distribution.
 *
 * The board pool from fit-distribution.ts is biased: the remote-jobs boards
 * serve tech and sales roles, while this profile targets application support
 * and implementation work. This script pulls a corpus that is actually in the
 * user's target lane (via Adzuna, using the saved target titles plus adjacent
 * roles) and scores it with the same engine, so the alert threshold is
 * calibrated on postings the user would realistically be reading.
 *
 * Usage:
 *   cd v2 && bun scripts/calibrate/targeted-corpus.ts
 */
import { eq } from "drizzle-orm";
import { db } from "#lib/server/db";
import { user as userTable } from "#lib/server/db/schema";
import { makeFingerprint, normalizeUrl, type JobListing } from "#lib/server/job-sources";
import {
  computeScore,
  listingRelevance,
  listingToScoreRow,
  loadTrackerContext,
} from "#lib/server/opportunity-search";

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

async function fetchAdzuna(query: string): Promise<AdzunaRow[]> {
  const url =
    `https://api.adzuna.com/v1/api/jobs/us/search/1` +
    `?app_id=${encodeURIComponent(ADZUNA_APP_ID)}&app_key=${encodeURIComponent(ADZUNA_APP_KEY)}` +
    `&results_per_page=30&sort_by=date&what=${encodeURIComponent(query)}`;
  const response = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/125.0 Safari/537.36" },
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error(`Adzuna ${response.status} for "${query}"`);
  const body = (await response.json()) as { results?: AdzunaRow[] };
  return body.results ?? [];
}

function percentile(sorted: number[], p: number) {
  if (!sorted.length) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.round((p / 100) * (sorted.length - 1))));
  return sorted[index];
}

async function main() {
  const users = await db.select().from(userTable);
  const target = users.find((u) => u.email === process.env.BOOTSTRAP_ADMIN_EMAIL) ?? users[0];
  const context = await loadTrackerContext(target.id);
  console.log(`profile: ${target.name} <${target.email}>`);
  console.log(`context: ${context.skills.length} skills · ${context.jobs.length} work chapters · ${context.contacts.length} contacts`);

  const listings: JobListing[] = [];
  const seen = new Set<string>();
  let failures = 0;

  for (const query of QUERIES) {
    try {
      const rows = await fetchAdzuna(query);
      for (const row of rows) {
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
      console.log(`  fetched "${query}" → ${rows.length} rows`);
    } catch (error) {
      failures++;
      console.log(`  query "${query}" failed: ${error instanceof Error ? error.message : error}`);
    }
  }

  console.log(`\ncorpus: ${listings.length} unique postings from ${QUERIES.length} target-lane queries (${failures} failed)\n`);
  if (!listings.length) return;

  const scored = listings.map((listing) => {
    const score = computeScore(listingToScoreRow(listing), context);
    return {
      title: listing.title,
      company: listing.company,
      source: listing.source,
      fit: score.fit,
      readiness: score.readiness,
      risk: score.risk,
      desire: score.desire,
      leverage: score.leverage,
      timing: score.timing,
      label: score.label,
      reasons: score.reasons,
      gaps: score.gaps,
      skills: score.matchedSkills,
    };
  });

  const fits = scored.map((s) => s.fit).sort((a, b) => a - b);
  const mean = fits.reduce((a, b) => a + b, 0) / fits.length;
  console.log("=== FIT DISTRIBUTION (target-lane corpus) ===");
  console.log(`n=${fits.length}  min=${fits[0]}  max=${fits[fits.length - 1]}  mean=${mean.toFixed(1)}`);
  console.log(
    `p10=${percentile(fits, 10)}  p25=${percentile(fits, 25)}  p50=${percentile(fits, 50)}  ` +
      `p75=${percentile(fits, 75)}  p90=${percentile(fits, 90)}`,
  );

  const buckets = new Map<string, number>();
  for (const value of fits) {
    const bucket = `${Math.floor(value / 10) * 10}-${Math.floor(value / 10) * 10 + 9}`;
    buckets.set(bucket, (buckets.get(bucket) ?? 0) + 1);
  }
  console.log("\n=== HISTOGRAM ===");
  for (const [bucket, count] of [...buckets.entries()].sort((a, b) => Number(a[0]) - Number(b[0]))) {
    console.log(`${bucket.padEnd(7)} ${String(count).padStart(3)}  ${"#".repeat(Math.round((count / fits.length) * 55))}`);
  }

  console.log("\n=== THRESHOLD BEHAVIOUR ===");
  for (const candidate of [50, 55, 60, 65, 70, 75, 80, 85, 90]) {
    const atOrAbove = fits.filter((f) => f >= candidate).length;
    const share = ((atOrAbove / fits.length) * 100).toFixed(1);
    console.log(
      `  threshold ${String(candidate).padStart(2)}: ${String(atOrAbove).padStart(3)}/${fits.length} (${share.padStart(5)}%) auto-import, ` +
        `${(100 - Number(share)).toFixed(1)}% show the alert`,
    );
  }

  console.log("\n=== AXIS BREAKDOWN (median listing) ===");
  const median = scored[Math.floor(scored.length / 2)];
  if (median) {
    console.log(`  ${median.fit}/100  ${median.title} — ${median.company}`);
    console.log(
      `  readiness=${median.readiness} desire=${median.desire} leverage=${median.leverage} ` +
        `risk=${median.risk} timing=${median.timing} label=${median.label}`,
    );
    for (const reason of median.reasons) console.log(`    strong: ${reason}`);
    for (const gap of median.gaps) console.log(`    gap:    ${gap}`);
  }

  console.log("\n=== APPLY_FIRST COMPOSITION ===");
  const applyFirst = scored.filter((s) => s.label === "apply_first");
  console.log(`  ${applyFirst.length}/${scored.length} (${((applyFirst.length / scored.length) * 100).toFixed(1)}%)`);
  for (const item of applyFirst.slice(0, 6)) {
    console.log(`   ${String(item.fit).padStart(3)} r=${item.readiness} risk=${item.risk}  ${item.title} — ${item.company}`);
  }

  console.log("\n=== TOP 12 BY FIT ===");
  for (const item of [...scored].sort((a, b) => b.fit - a.fit).slice(0, 12)) {
    console.log(
      `  ${String(item.fit).padStart(3)} r=${String(item.readiness).padStart(3)} risk=${String(item.risk).padStart(2)} ` +
        `${item.label.padEnd(22)} ${item.title} — ${item.company}`,
    );
  }

  console.log("\n=== BOTTOM 6 BY FIT ===");
  for (const item of [...scored].sort((a, b) => a.fit - b.fit).slice(0, 6)) {
    console.log(
      `  ${String(item.fit).padStart(3)} r=${String(item.readiness).padStart(3)} risk=${String(item.risk).padStart(2)} ` +
        `${item.label.padEnd(22)} ${item.title} — ${item.company}`,
    );
  }

  await db.$client.end();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
