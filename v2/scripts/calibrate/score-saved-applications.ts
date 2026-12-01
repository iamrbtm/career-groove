/**
 * Score the jobs the user has actually saved, with the real posting text.
 *
 * This is the honest end-to-end check: two real postings, the real profile,
 * the real engine.
 */
import { db } from "#lib/server/db";
import { user as userTable } from "#lib/server/db/schema";
import { applications } from "#lib/server/db/schema";
import { buildProfileSnapshot } from "#lib/server/match/profile";
import { extractPostingFacts } from "#lib/server/match/posting-facts";
import { scoreMatch } from "#lib/server/match/score";

const TAGS = ["family room specialist", "front desk student worker"];

function applyTags(snapshot: Awaited<ReturnType<typeof buildProfileSnapshot>>) {
  const tagged = {
    ...snapshot,
    chapters: snapshot.chapters.map((chapter) => {
      const key = TAGS.find((tag) => chapter.title.toLowerCase().includes(tag));
      return key ? { ...chapter, taggedFamily: "support" as const } : chapter;
    }),
  };
  const yearsByFamily: Record<string, number> = {};
  let targetYears = 0;
  let transferableYears = 0;
  for (const chapter of tagged.chapters) {
    const years = chapter.months / 12;
    const family = chapter.taggedFamily ?? chapter.family;
    yearsByFamily[family] = (yearsByFamily[family] ?? 0) + years;
    if (snapshot.targetFamilies.includes(family)) targetYears += years;
    else if (["customer_service", "administration", "operations", "finance", "retail", "education", "logistics"].includes(family)) {
      transferableYears += years * 0.5;
    }
  }
  tagged.yearsByFamily = Object.fromEntries(
    Object.entries(yearsByFamily).map(([key, value]) => [key, Number(value.toFixed(2))]),
  );
  tagged.targetYears = Number(targetYears.toFixed(2));
  tagged.transferableYears = Number(transferableYears.toFixed(2));
  return tagged;
}

async function main() {
  const users = await db.select().from(userTable);
  const target = users.find((user) => user.email === process.env.BOOTSTRAP_ADMIN_EMAIL) ?? users[0];
  const snapshot = await buildProfileSnapshot(target.id);
  const tagged = applyTags(snapshot);

  const rows = await db.select().from(applications);
  for (const row of rows) {
    const facts = extractPostingFacts({
      title: row.title,
      company: row.company,
      location: row.location,
      description: row.jobDescription ?? "",
    });
    for (const [label, source] of [
      ["untagged", snapshot],
      ["tagged", tagged],
    ] as const) {
      const score = scoreMatch(facts, source);
      console.log(`\n${"=".repeat(74)}\n${row.title} — ${row.company}  [${label}]\n${"=".repeat(74)}`);
      console.log(`  ${score.total}/100 · ${score.band} · confidence ${score.confidence} · coverage ${(score.coverage * 100).toFixed(0)}%`);
      console.log(`  ${score.summary}`);
      for (const component of score.components) {
        if (component.max <= 0) continue;
        const bar = "█".repeat(Math.round((component.earned / component.max) * 20)).padEnd(20, "·");
        console.log(`    ${component.label.padEnd(16)} ${bar} ${String(component.earned).padStart(5)}/${component.max}  ${component.detail}`);
      }
      if (score.reasons.length) {
        console.log("    strengths:");
        for (const reason of score.reasons) console.log(`      + ${reason}`);
      }
      if (score.gaps.length) {
        console.log("    gaps:");
        for (const gap of score.gaps) console.log(`      - ${gap}`);
      }
    }
  }
  await db.$client.end();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
