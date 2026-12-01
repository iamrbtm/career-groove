/**
 * Adaptive query prioritization (Epic 8).
 *
 * Scores each generated query plan item by combining six evidence-based
 * weights documented in MASTER_DEVELOPMENT_PLAN.md Section 6.5:
 *
 *   35% qualified-match yield       — fraction of results that qualified
 *   20% average qualification score — mean assessment score
 *   15% unique discovery rate       — new candidates per execution
 *   15% coverage urgency            — remaining geographic/ATS gaps
 *   10% cost efficiency             — estimated cost per qualified candidate
 *    5% exploration value           — novelty / underrun signal
 *
 * The output is a priority score 0–100 and a ranking. Higher scores are
 * tried first. The planner uses the QueryStore for evidence (new candidates,
 * qualified matches, costs).
 */

import type { QueryStrategy, QueryPlanItem } from "./query-generator";
import { generateQueryPlan, dedupeQueryItems, type QueryGenerationOptions } from "./query-generator";
import { QueryStore, type QueryExecutionRecord } from "./query-store";

export type PrioritizationWeights = {
  qualifiedMatchYieldWeight: number;
  averageQualificationScoreWeight: number;
  uniqueDiscoveryRateWeight: number;
  coverageUrgencyWeight: number;
  costEfficiencyWeight: number;
  explorationValueWeight: number;
};

export const DEFAULT_PRIORITY_WEIGHTS: PrioritizationWeights = {
  qualifiedMatchYieldWeight: 35,
  averageQualificationScoreWeight: 20,
  uniqueDiscoveryRateWeight: 15,
  coverageUrgencyWeight: 15,
  costEfficiencyWeight: 10,
  explorationValueWeight: 5,
};

export type QueryPriorityComponents = {
  qualifiedMatchYield: number;
  averageQualificationScore: number;
  uniqueDiscoveryRate: number;
  coverageUrgency: number;
  costEfficiency: number;
  explorationValue: number;
};

export type QueryPriority = {
  /** Raw priority score 0–100 (higher = try first). */
  score: number;
  /** Underlying components (each 0–100). */
  components: QueryPriorityComponents;
  /** The original query plan item. */
  item: QueryPlanItem;
  /** Reason text for the score (explains to a human reviewer). */
  rationale: string;
};

/** Score a single query plan item using the store's execution history. */
export function scoreQueryItem(
  item: QueryPlanItem,
  store: QueryStore,
  weights: PrioritizationWeights = DEFAULT_PRIORITY_WEIGHTS
): QueryPriority {
  const rec = store.get(itemKey(item));

  if (!rec) {
    // No history: treat as exploratory first-run query.
    return {
      score: 25,
      components: {
        qualifiedMatchYield: 50,
        averageQualificationScore: 50,
        uniqueDiscoveryRate: 100,
        coverageUrgency: 50,
        costEfficiency: 50,
        explorationValue: 100,
      },
      item,
      rationale: "No prior execution data — treated as exploratory first-run query.",
    };
  }

  const executions = Math.max(1, rec.qualifiedMatches + (rec.resultsReturned ?? 0) - rec.duplicates);
  const qualifiedMatchYield = Math.round((rec.qualifiedMatches / executions) * 100);
  const avgQualificationScore = Math.round((rec.averageMatchScore ?? 50) * 100);

  const discoveryTotal = Math.max(1, rec.newCandidates + rec.duplicates);
  const uniqueDiscoveryRate = Math.round((rec.newCandidates / discoveryTotal) * 100);

  const knownGeographies = new Set<string>();
  for (const [, other] of store.iterate()) {
    if (other.geographicTarget) knownGeographies.add(other.geographicTarget);
  }
  const hasNewGeography = !knownGeographies.has(rec.geographicTarget);
  const coverageUrgency = hasNewGeography ? 80 : 30;

  let costEfficiency: number;
  if (rec.qualifiedMatches >= 1 && rec.estimatedCostUsd <= 0.05) {
    costEfficiency = 90;
  } else if (rec.estimatedCostUsd > 0.2) {
    costEfficiency = 20;
  } else {
    costEfficiency = Math.max(20, Math.round(70 - (rec.estimatedCostUsd / Math.max(1, rec.qualifiedMatches)) * 20));
  }

  const executionCount = Math.max(1, rec.resultsReturned ?? 0);
  const explorationValue = executionCount <= 2 ? 100 : executionCount >= 10 ? 20 : Math.round(60 - executionCount * 5);

  const rawScore =
    (qualifiedMatchYield * weights.qualifiedMatchYieldWeight +
      avgQualificationScore * weights.averageQualificationScoreWeight +
      uniqueDiscoveryRate * weights.uniqueDiscoveryRateWeight +
      coverageUrgency * weights.coverageUrgencyWeight +
      costEfficiency * weights.costEfficiencyWeight +
      explorationValue * weights.explorationValueWeight) /
    100;

  const score = Math.min(100, Math.max(0, Math.round(rawScore)));

  return {
    score,
    components: {
      qualifiedMatchYield,
      averageQualificationScore: avgQualificationScore,
      uniqueDiscoveryRate,
      coverageUrgency,
      costEfficiency,
      explorationValue,
    },
    item,
    rationale:
      `yield=${qualifiedMatchYield}% score=${avgQualificationScore}% discovery=${uniqueDiscoveryRate}% ` +
      `coverage=${coverageUrgency}% cost=${costEfficiency}% exploration=${explorationValue}%`,
  };
}

/** Stable dedupe key for a query plan item. */
export function itemKey(item: Pick<QueryPlanItem, "strategy" | "occupationFamily" | "geographicTarget" | "query">): string {
  return `${item.strategy}|${item.occupationFamily}|${item.geographicTarget}|${item.query}`;
}

/** Rank a set of query plan items by priority score (descending). */
export function rankQueryItems(
  items: readonly QueryPlanItem[],
  store: QueryStore,
  weights: PrioritizationWeights = DEFAULT_PRIORITY_WEIGHTS
): { item: QueryPlanItem; priority: QueryPriority }[] {
  const scored = items.map((item) => ({ item, priority: scoreQueryItem(item, store, weights) }));
  return scored.sort((a, b) => b.priority.score - a.priority.score);
}

export function generateAndRankQueryPlan(
  opts: QueryGenerationOptions,
  store: QueryStore,
  weights: PrioritizationWeights = DEFAULT_PRIORITY_WEIGHTS
): { items: { item: QueryPlanItem; priority: QueryPriority }[]; summary: ReturnType<QueryStore["summary"]> } {
  const rawPlan = generateQueryPlan(opts);
  const deduped = dedupeQueryItems(rawPlan);
  const ranked = rankQueryItems(deduped, store, weights);
  return { items: ranked, summary: store.summary() };
}
