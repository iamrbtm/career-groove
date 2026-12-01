/**
 * Prototype scorer — runs the new match model over the cached target-lane
 * corpus, prints the distribution, three full scorecards, and the A/B for
 * tagging work chapters with the role family they actually cover.
 *
 * Usage: cd v2 && bun scripts/calibrate/prototype-score.ts
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { db } from "#lib/server/db";
import { user as userTable } from "#lib/server/db/schema";
import { buildProfileSnapshot, type ProfileSnapshot } from "#lib/server/match/profile";
import { extractPostingFacts } from "#lib/server/match/posting-facts";
import { scoreMatch, type MatchScore } from "#lib/server/match/score";
import type { RoleFamily } from "#lib/server/match/roles";

const CACHE = resolve(
  "scripts/calibrate/.corpus-full.json",
);

type CorpusRow = {
  title: string;
  company: string;
  location: string | null;
  description: string;
  sourceUrl: string;
};

function percentile(sorted: number[], p: number) {
  if (!sorted.length) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.round((p / 100) * (sorted.length - 1))));
  return sorted[index];
}

function band(counts: Map<string, number>) {
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
}

function printCard(score: MatchScore, facts: { title: string; company: string }, label: string) {
  console.log(`\n${"─".repeat(78)}\n${label}\n${facts.title} — ${facts.company}\n${"─".repeat(78)}`);
  console.log(`  ${score.total}/100  ·  ${score.band.toUpperCase()}  ·  confidence ${score.confidence}`);
  console.log(`  ${score.summary}`);
  console.log("  components:");
  for (const component of score.components) {
    const bar = "█".repeat(Math.round((component.earned / component.max) * 22)).padEnd(22, "·");
    console.log(
      `    ${component.label.padEnd(16)} ${bar} ${String(component.earned).padStart(5)}/${component.max}   ${component.detail}`,
    );
  }
  if (score.reasons.length) {
    console.log("  strengths:");
    for (const reason of score.reasons) console.log(`    + ${reason}`);
  }
  if (score.gaps.length) {
    console.log("  gaps:");
    for (const gap of score.gaps) console.log(`    - ${gap}`);
  }
  if (score.improvements.length) {
    console.log("  what would raise this:");
    for (const improvement of score.improvements) console.log(`    → ${improvement}`);
  }
}

async function main() {
  const corpus = JSON.parse(readFileSync(CACHE, "utf8")) as CorpusRow[];
  const users = await db.select().from(userTable);
  const target = users.find((user) => user.email === process.env.BOOTSTRAP_ADMIN_EMAIL) ?? users[0];
  const snapshot = await buildProfileSnapshot(target.id);

  console.log("=== PROFILE SNAPSHOT ===");
  console.log(`  skills: ${snapshot.skills.length} (${snapshot.skills.filter((s) => s.evidenceStrength === 1).length} proved by a work chapter)`);
  console.log(`  chapters: ${snapshot.chapters.length}`);
  console.log(`  target families: ${snapshot.targetFamilies.join(", ")}`);
  console.log(`  target years: ${snapshot.targetYears}  ·  transferable: ${snapshot.transferableYears}  ·  total span: ${snapshot.totalYears}`);
  console.log(`  years by family: ${JSON.stringify(snapshot.yearsByFamily)}`);
  console.log(`  max seniority: ${snapshot.maxSeniority}`);
  console.log("  chapters by family:");
  for (const chapter of snapshot.chapters) {
    console.log(
      `    ${(chapter.months / 12).toFixed(1).padStart(5)}y  ${chapter.effectiveFamily.padEnd(18)} [${chapter.familySource}] ${chapter.title} @ ${chapter.company}` +
        (chapter.familySource === "skills" ? `  ← ${chapter.inferredEvidence.join(", ")}` : ""),
    );
  }

  const scoreAll = (source: ProfileSnapshot) =>
    corpus.map((row) => {
      const facts = extractPostingFacts({
        title: row.title,
        company: row.company,
        location: row.location,
        description: row.description,
      });
      return { row, facts, score: scoreMatch(facts, source) };
    });

  const scored = scoreAll(snapshot);
  const fits = scored.map((entry) => entry.score.total).sort((a, b) => a - b);
  const mean = fits.reduce((a, b) => a + b, 0) / fits.length;

  console.log(`\n=== DISTRIBUTION (${fits.length} target-lane postings) ===`);
  console.log(
    `mean=${mean.toFixed(1)}  p10=${percentile(fits, 10)}  p25=${percentile(fits, 25)}  p50=${percentile(fits, 50)}  ` +
      `p75=${percentile(fits, 75)}  p90=${percentile(fits, 90)}  max=${fits[fits.length - 1]}  min=${fits[0]}`,
  );
  const buckets = new Map<string, number>();
  for (const value of fits) {
    const bucket = `${Math.floor(value / 10) * 10}-${Math.floor(value / 10) * 10 + 9}`;
    buckets.set(bucket, (buckets.get(bucket) ?? 0) + 1);
  }
  for (const [bucket, count] of [...buckets.entries()].sort((a, b) => Number(a[0]) - Number(b[0]))) {
    console.log(`  ${bucket.padEnd(7)} ${String(count).padStart(3)}  ${"#".repeat(Math.round((count / fits.length) * 50))}`);
  }
  console.log("\n  threshold behaviour:");
  for (const candidate of [70, 80, 85, 90]) {
    const atOrAbove = fits.filter((value) => value >= candidate).length;
    console.log(
      `    ${candidate}: ${String(atOrAbove).padStart(3)}/${fits.length} (${((atOrAbove / fits.length) * 100).toFixed(1)}%) auto-import`,
    );
  }
  const bands = new Map<string, number>();
  for (const entry of scored) bands.set(entry.score.band, (bands.get(entry.score.band) ?? 0) + 1);
  console.log("\n  bands:", band(bands).map(([label, count]) => `${label}=${count}`).join("  "));

  const sorted = [...scored].sort((a, b) => b.score.total - a.score.total);
  printCard(sorted[0].score, sorted[0].row, "TOP SCORE");
  printCard(sorted[Math.floor(sorted.length / 2)].score, sorted[Math.floor(sorted.length / 2)].row, "MEDIAN SCORE");
  printCard(sorted[sorted.length - 1].score, sorted[sorted.length - 1].row, "BOTTOM SCORE");

  /* ------------------------------------------------------------------ A/B */
  console.log(
    `\n${"=".repeat(78)}\nA/B — how the score changes as work history is read more accurately\n${"=".repeat(78)}`,
  );

  const recompute = (chapters: ProfileSnapshot["chapters"], base: ProfileSnapshot): ProfileSnapshot => {
    const yearsByFamily: Record<string, number> = {};
    let targetYears = 0;
    let transferableYears = 0;
    for (const chapter of chapters) {
      const years = chapter.months / 12;
      const family = chapter.effectiveFamily;
      yearsByFamily[family] = (yearsByFamily[family] ?? 0) + years;
      if (base.targetFamilies.includes(family)) targetYears += years;
      else if (["customer_service", "administration", "operations", "finance", "retail", "education", "logistics"].includes(family)) {
        transferableYears += years * 0.5;
      }
    }
    return {
      ...base,
      chapters,
      yearsByFamily: Object.fromEntries(
        Object.entries(yearsByFamily).map(([key, value]) => [key, Number(value.toFixed(2))]),
      ),
      targetYears: Number(targetYears.toFixed(2)),
      transferableYears: Number(transferableYears.toFixed(2)),
    };
  };

  // 1. Title only: what the old heuristic could see.
  const titleOnly = recompute(
    snapshot.chapters.map((chapter) => ({
      ...chapter,
      effectiveFamily: chapter.family,
      familySource: "title" as const,
    })),
    snapshot,
  );

  // 2. Current: title + skills attached to each chapter.
  const inferred = snapshot;

  // 3. Explicit tags: the user tells the app what the role was.
  const TAGS: Array<{ match: string; family: RoleFamily }> = [
    { match: "Family Room Specialist", family: "support" },
    { match: "Front Desk Student Worker", family: "support" },
    { match: "Owner Operator", family: "operations" },
    { match: "Driver / Office Assistant", family: "administration" },
  ];
  const tagged = recompute(
    snapshot.chapters.map((chapter) => {
      const tag = TAGS.find((candidate) => chapter.title.includes(candidate.match));
      return tag
        ? { ...chapter, taggedFamily: tag.family, effectiveFamily: tag.family, familySource: "tag" as const }
        : chapter;
    }),
    snapshot,
  );

  const variants = [
    ["title only", titleOnly],
    ["title + skills", inferred],
    ["explicit tags", tagged],
  ] as const;

  for (const [label, variant] of variants) {
    const variantScored = scoreAll(variant);
    const variantFits = variantScored.map((entry) => entry.score.total).sort((a, b) => a - b);
    console.log(
      `\n  ${label.padEnd(15)} target years ${String(variant.targetYears).padStart(5)}  transferable ${String(variant.transferableYears).padStart(5)}  ·  ` +
        `p50=${percentile(variantFits, 50)}  p75=${percentile(variantFits, 75)}  p90=${percentile(variantFits, 90)}  ` +
        `>=85: ${variantFits.filter((v) => v >= 85).length}`,
    );
  }

  const inferredScored = scoreAll(inferred);
  const taggedScored = scoreAll(tagged);
  const deltas = inferredScored
    .map((entry, index) => ({
      row: entry.row,
      before: entry.score.total,
      after: taggedScored[index].score.total,
    }))
    .filter((entry) => entry.after !== entry.before)
    .sort((a, b) => b.after - b.before - (b.before - a.before));
  console.log(`\n  explicit tags changed ${deltas.length} of ${inferredScored.length} scores:`);
  for (const delta of deltas.slice(0, 8)) {
    console.log(
      `    ${String(delta.before).padStart(3)} → ${String(delta.after).padStart(3)}  (${delta.after > delta.before ? "+" : ""}${delta.after - delta.before})  ${delta.row.title}`,
    );
  }

  await db.$client.end();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
