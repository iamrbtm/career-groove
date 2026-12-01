/**
 * Fit-score distribution test.
 *
 * Runs the real scoring engine (the same computeScore the app uses) over a
 * live corpus of job postings, using the real saved profile, and prints the
 * distribution. This is how the "alert if under 80" threshold gets chosen from
 * evidence instead of intuition.
 *
 * Usage:
 *   cd v2 && bun scripts/calibrate/fit-distribution.ts [--threshold 80]
 */
import { eq } from "drizzle-orm";
import { db } from "#lib/server/db";
import { user as userTable } from "#lib/server/db/schema";
import { fetchRealListings } from "#lib/server/job-sources";
import {
  computeScore,
  listingRelevance,
  listingToScoreRow,
  loadTrackerContext,
} from "#lib/server/opportunity-search";

const thresholdArg = process.argv.find((a) => a.startsWith("--threshold="));
const thresholdIndex = process.argv.indexOf("--threshold");
const threshold = Number(
  thresholdArg?.split("=")[1] ??
    (thresholdIndex > 0 ? process.argv[thresholdIndex + 1] : undefined) ??
    80,
);

function percentile(sorted: number[], p: number) {
  if (!sorted.length) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.round((p / 100) * (sorted.length - 1))));
  return sorted[index];
}

function histogram(values: number[]) {
  const buckets = new Map<string, number>();
  for (const value of values) {
    const bucket = `${Math.floor(value / 10) * 10}-${Math.floor(value / 10) * 10 + 9}`;
    buckets.set(bucket, (buckets.get(bucket) ?? 0) + 1);
  }
  return [...buckets.entries()].sort((a, b) => Number(a[0]) - Number(b[0]));
}

async function main() {
  const rows = await db.select().from(userTable);
  if (!rows.length) throw new Error("No users in the database.");
  const target =
    rows.find((r) => r.email === process.env.BOOTSTRAP_ADMIN_EMAIL) ?? rows[0];
  console.log(`profile: ${target.name} <${target.email}>`);

  const context = await loadTrackerContext(target.id);
  console.log(
    `context: ${context.skills.length} skills · ${context.jobs.length} work chapters · ` +
      `${context.contacts.length} contacts · desired titles: ${JSON.stringify(context.preferences.desiredTitles)}`,
  );

  const listings = await fetchRealListings({
    titles: context.preferences.desiredTitles,
    skills: context.skills,
  });
  console.log(`corpus: ${listings.length} live listings fetched from the job boards\n`);

  const scored = listings.map((listing) => {
    const score = computeScore(listingToScoreRow(listing), context);
    return {
      title: listing.title,
      company: listing.company,
      source: listing.source,
      fit: score.fit,
      label: score.label,
      readiness: score.readiness,
      risk: score.risk,
      reasons: score.reasons,
      gaps: score.gaps,
    };
  });

  const fits = scored.map((s) => s.fit).sort((a, b) => a - b);
  const mean = fits.reduce((sum, value) => sum + value, 0) / (fits.length || 1);

  console.log("=== FIT DISTRIBUTION ===");
  console.log(`n=${fits.length}  min=${fits[0]}  max=${fits[fits.length - 1]}  mean=${mean.toFixed(1)}`);
  console.log(
    `p10=${percentile(fits, 10)}  p25=${percentile(fits, 25)}  p50=${percentile(fits, 50)}  ` +
      `p75=${percentile(fits, 75)}  p90=${percentile(fits, 90)}`,
  );

  console.log("\n=== HISTOGRAM ===");
  for (const [bucket, count] of histogram(fits)) {
    const bar = "#".repeat(Math.round((count / fits.length) * 60));
    console.log(`${bucket.padEnd(7)} ${String(count).padStart(3)}  ${bar}`);
  }

  console.log("\n=== THRESHOLD BEHAVIOUR (auto-import if fit >= threshold) ===");
  for (const candidate of [50, 60, 70, 75, 80, 85, 90]) {
    const atOrAbove = fits.filter((f) => f >= candidate).length;
    const share = ((atOrAbove / fits.length) * 100).toFixed(1);
    console.log(
      `  threshold ${String(candidate).padStart(2)}: ${String(atOrAbove).padStart(3)}/${fits.length} (${share.padStart(5)}%) auto-import, ` +
        `${(100 - Number(share)).toFixed(1)}% show the alert`,
    );
  }

  // The raw pool mixes in roles the user would never consider (this profile
  // targets support/analyst work, the boards mostly serve tech and sales).
  // The extension, though, is used on postings the user is already reading —
  // so the relevant subset is the fairer corpus for calibrating the alert.
  const relevant = scored.filter((item) =>
    listingRelevance(
      { title: item.title, company: item.company } as never,
      context,
    ).keep,
  );
  const relevantFits = relevant.map((s) => s.fit).sort((a, b) => a - b);
  console.log("\n=== RELEVANT SUBSET (titles matching the saved target roles) ===");
  console.log(`n=${relevantFits.length} of ${scored.length}`);
  if (relevantFits.length) {
    console.log(
      `min=${relevantFits[0]}  max=${relevantFits[relevantFits.length - 1]}  ` +
        `mean=${(relevantFits.reduce((a, b) => a + b, 0) / relevantFits.length).toFixed(1)}  ` +
        `p25=${percentile(relevantFits, 25)}  p50=${percentile(relevantFits, 50)}  ` +
        `p75=${percentile(relevantFits, 75)}  p90=${percentile(relevantFits, 90)}`,
    );
    for (const [bucket, count] of histogram(relevantFits)) {
      const bar = "#".repeat(Math.round((count / relevantFits.length) * 50));
      console.log(`  ${bucket.padEnd(7)} ${String(count).padStart(3)}  ${bar}`);
    }
    console.log("  threshold behaviour:");
    for (const candidate of [60, 70, 75, 80, 85, 90]) {
      const atOrAbove = relevantFits.filter((f) => f >= candidate).length;
      const share = ((atOrAbove / relevantFits.length) * 100).toFixed(1);
      console.log(
        `    ${String(candidate).padStart(2)}: ${String(atOrAbove).padStart(3)}/${relevantFits.length} (${share.padStart(5)}%) auto-import, ` +
          `${(100 - Number(share)).toFixed(1)}% alert`,
      );
    }
  }

  console.log(`\n=== LABEL MIX (threshold ${threshold}) ===`);
  const labels = new Map<string, number>();
  for (const item of scored) labels.set(item.label, (labels.get(item.label) ?? 0) + 1);
  for (const [label, count] of [...labels.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${label.padEnd(24)} ${count}`);
  }

  const applyFirst = scored.filter((s) => s.label === "apply_first");
  console.log(
    `\n=== "apply_first" label: ${applyFirst.length}/${scored.length} ` +
      `(${((applyFirst.length / scored.length) * 100).toFixed(1)}%) ===`,
  );
  const labelBelow = applyFirst.filter((s) => s.fit < threshold);
  console.log(`  of those, ${labelBelow.length} sit below fit ${threshold}`);

  console.log("\n=== TOP 10 BY FIT ===");
  for (const item of scored.sort((a, b) => b.fit - a.fit).slice(0, 10)) {
    console.log(`  ${String(item.fit).padStart(3)}  ${item.label.padEnd(22)} ${item.title} — ${item.company}`);
  }

  console.log("\n=== BOTTOM 5 BY FIT ===");
  for (const item of scored.sort((a, b) => a.fit - b.fit).slice(0, 5)) {
    console.log(`  ${String(item.fit).padStart(3)}  ${item.label.padEnd(22)} ${item.title} — ${item.company}`);
  }

  console.log("\n=== SAMPLE BREAKDOWN (median-ish listing) ===");
  const median = scored[Math.floor(scored.length / 2)];
  if (median) {
    console.log(`  ${median.fit}/100  ${median.title} — ${median.company}`);
    for (const reason of median.reasons) console.log(`    strong: ${reason}`);
    for (const gap of median.gaps) console.log(`    gap:    ${gap}`);
  }

  await db.$client.end();
}

main().catch(async (error) => {
  console.error(error);
  process.exit(1);
});
