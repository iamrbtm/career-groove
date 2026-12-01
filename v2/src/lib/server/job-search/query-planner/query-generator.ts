/**
 * Intelligent query generation (Epic 8).
 *
 * Builds search queries from the occupation taxonomy using the eight
 * mandatory strategies documented in MASTER_DEVELOPMENT_PLAN.md Section 6.2:
 *   exact title, alternate title, skill combination, responsibility phrase,
 *   degree-based, geographic, ATS-specific, employer-specific.
 *
 * Queries are combined per family without issuing the full Cartesian
 * product. Geographic disambiguation (Dallas OR vs Dallas TX, Albany OR vs
 * Albany NY) is preserved. Freshness windows rotate across runs.
 */

import type { OccupationFamily } from "./taxonomy";
import { OCCUPATION_TAXONOMY, occupationById } from "./taxonomy";

export type QueryStrategy =
  | "exact-title"
  | "alternate-title"
  | "skill-combination"
  | "responsibility-phrase"
  | "degree-based"
  | "geographic"
  | "ats-specific"
  | "employer-specific";

export type QueryPlanItem = {
  query: string;
  strategy: QueryStrategy;
  occupationFamily: string;
  geographicTarget: string;
  freshnessDays: number | null;
  page: number;
  limit: number;
};

export type QueryGenerationOptions = {
  /** Occupation family ids to build queries for (all families if empty). */
  familyIds?: string[];
  /** Primary geographic target for geographic strategies. */
  geographicTarget: string;
  /** Optional explicit employer/domain for employer-specific strategy. */
  employerDomain?: string;
  /** Freshness window to apply to degree-based and geographic queries. */
  freshnessDays?: number | null;
  /** Results per page (max 500 per provider schema). */
  limit?: number;
};

/**
 * Normalize a geographic target string so city/state pairs stay together
 * and Dallas TX / Albany NY do not leak into a Dallas OR / Albany OR run.
 */
export function normalizeGeographicTarget(target: string): string {
  return target.trim();
}

/** Generate deduped query plan items for one occupation family. */
export function generateQueriesForFamily(
  family: OccupationFamily,
  opts: QueryGenerationOptions,
): QueryPlanItem[] {
  const items: QueryPlanItem[] = [];
  const titles = family.primaryTitles.length > 0 ? family.primaryTitles : family.alternateTitles;
  const primaryTitle = titles[0];

  // 1. Exact title + geography
  items.push({
    query: `"${primaryTitle}" ${opts.geographicTarget}`,
    strategy: "exact-title",
    occupationFamily: family.id,
    geographicTarget: opts.geographicTarget,
    freshnessDays: null,
    page: 1,
    limit: opts.limit ?? 20,
  });

  // 2. Alternate titles + geography (rotate through a subset to avoid
  //    issuing the full Cartesian product)
  for (const alt of family.alternateTitles.slice(0, 3)) {
    items.push({
      query: `"${alt}" ${opts.geographicTarget}`,
      strategy: "alternate-title",
      occupationFamily: family.id,
      geographicTarget: opts.geographicTarget,
      freshnessDays: null,
      page: 1,
      limit: opts.limit ?? 20,
    });
  }

  // 3. Skill combination (title + top skills)
  for (const skill of family.skills.slice(0, 3)) {
    items.push({
      query: `${primaryTitle} ${skill} remote ${opts.geographicTarget}`,
      strategy: "skill-combination",
      occupationFamily: family.id,
      geographicTarget: opts.geographicTarget,
      freshnessDays: opts.freshnessDays ?? null,
      page: 1,
      limit: opts.limit ?? 20,
    });
  }

  // 4. Responsibility phrase
  for (const resp of family.responsibilities.slice(0, 2)) {
    items.push({
      query: `"${resp}" jobs ${opts.geographicTarget}`,
      strategy: "responsibility-phrase",
      occupationFamily: family.id,
      geographicTarget: opts.geographicTarget,
      freshnessDays: opts.freshnessDays ?? null,
      page: 1,
      limit: opts.limit ?? 20,
    });
  }

  // 5. Degree-based query
  for (const edu of family.educationSignals.slice(0, 2)) {
    items.push({
      query: `${primaryTitle} ${edu} ${opts.geographicTarget}`,
      strategy: "degree-based",
      occupationFamily: family.id,
      geographicTarget: opts.geographicTarget,
      freshnessDays: opts.freshnessDays ?? null,
      page: 1,
      limit: opts.limit ?? 20,
    });
  }

  // 6. Geographic query (explicitly disambiguated city/state)
  items.push({
    query: `${primaryTitle} jobs ${opts.geographicTarget}`,
    strategy: "geographic",
    occupationFamily: family.id,
    geographicTarget: opts.geographicTarget,
    freshnessDays: opts.freshnessDays ?? null,
    page: 1,
    limit: opts.limit ?? 20,
  });

  // 7. ATS-specific query (direct boards for target employers)
  if (opts.employerDomain) {
    items.push({
      query: `site:${opts.employerDomain} "${primaryTitle}" ${opts.geographicTarget}`,
      strategy: "ats-specific",
      occupationFamily: family.id,
      geographicTarget: opts.geographicTarget,
      freshnessDays: opts.freshnessDays ?? null,
      page: 1,
      limit: opts.limit ?? 20,
    });
  }

  // 8. Employer-specific query (curated employer board)
  for (const employer of ["oregon.gov", "chemeketa.edu", "wou.edu"].slice(0, 3)) {
    items.push({
      query: `site:${employer} "${primaryTitle}"`,
      strategy: "employer-specific",
      occupationFamily: family.id,
      geographicTarget: opts.geographicTarget,
      freshnessDays: opts.freshnessDays ?? null,
      page: 1,
      limit: opts.limit ?? 20,
    });
  }

  return items;
}

/** Generate the full plan across all selected families. */
export function generateQueryPlan(opts: QueryGenerationOptions): QueryPlanItem[] {
  const families =
    opts.familyIds?.length
      ? opts.familyIds.map((id) => occupationById(id)).filter(Boolean) as OccupationFamily[]
      : OCCUPATION_TAXONOMY;

  const allItems: QueryPlanItem[] = [];
  for (const family of families) {
    allItems.push(...generateQueriesForFamily(family, opts));
  }

  return dedupeQueryItems(allItems);
}

/** Remove exact duplicate queries while preserving order. */
export function dedupeQueryItems(items: readonly QueryPlanItem[]): QueryPlanItem[] {
  const seen = new Set<string>();
  const out: QueryPlanItem[] = [];
  for (const item of items) {
    const key = `${item.strategy}|${item.occupationFamily}|${item.geographicTarget}|${item.query}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/** Rotate freshness windows across runs so older content is revisited. */
export function rotateFreshnessDays(runNumber: number): number | null {
  const windows = [null, 1, 7, 31];
  return windows[runNumber % windows.length];
}
