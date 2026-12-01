/**
 * Query execution history and deduplication (Epic 8).
 *
 * Persists per-query performance so the planner can rank future queries by
 * observed yield rather than by guess. History is the substrate for the
 * adaptive prioritization in query-prioritizer.ts. Queries are keyed by a
 * stable identity so re-running the same query updates its stats rather than
 * creating a duplicate record.
 *
 * Fields follow MASTER_DEVELOPMENT_PLAN.md Section 6.4. History is stored
 * in-memory here; the durable table `job_search_query_runs` (Epic 2) backs
 * this in production. This class is the provider-agnostic in-process cache.
 */

import type { QueryStrategy, QueryPlanItem } from "./query-generator";

export type QueryExecutionRecord = {
  queryId: string;
  queryText: string;
  strategy: QueryStrategy;
  occupationFamily: string;
  providerId: string;
  geographicTarget: string;
  executedAt: string;
  resultsReturned: number;
  newCandidates: number;
  duplicates: number;
  verifiedPostings: number;
  qualifiedMatches: number;
  averageMatchScore: number;
  estimatedCostUsd: number;
  durationMs: number;
  errors: string[];
  lastSuccessAt: string | null;
};

/** Stable identity for a query: strategy + family + target + text. */
export function queryIdentity(item: Pick<QueryPlanItem, "strategy" | "occupationFamily" | "geographicTarget" | "query">): string {
  return `${item.strategy}|${item.occupationFamily}|${item.geographicTarget}|${item.query}`;
}

export class QueryStore {
  private readonly records = new Map<string, QueryExecutionRecord>();
  private readonly failures = new Map<string, number>();

  /** Record a successful or partial execution, merging with prior stats. */
  record(record: QueryExecutionRecord): void {
    const prev = this.records.get(record.queryId);
    const merged: QueryExecutionRecord = prev
      ? {
          ...record,
          // Accumulate counters across executions of the same query.
          resultsReturned: prev.resultsReturned + record.resultsReturned,
          newCandidates: prev.newCandidates + record.newCandidates,
          duplicates: prev.duplicates + record.duplicates,
          verifiedPostings: prev.verifiedPostings + record.verifiedPostings,
          qualifiedMatches: prev.qualifiedMatches + record.qualifiedMatches,
          errors: [...prev.errors, ...record.errors].slice(-25),
          // Average score over successful executions.
          averageMatchScore: this.weightedAverage(prev, record),
        }
      : record;
    this.records.set(record.queryId, merged);
    this.failures.delete(record.queryId);
  }

  /** Record a failed execution without producing results. */
  recordFailure(queryId: string, error: string): void {
    const count = (this.failures.get(queryId) ?? 0) + 1;
    this.failures.set(queryId, count);
    const prev = this.records.get(queryId);
    if (prev) {
      this.records.set(queryId, { ...prev, errors: [...prev.errors, error].slice(-25) });
    }
  }

  get(queryId: string): QueryExecutionRecord | null {
    return this.records.get(queryId) ?? null;
  }

  /** Iterate over all recorded query executions (read-only). */
  iterate(): IterableIterator<[string, QueryExecutionRecord]> {
    return this.records.entries();
  }

  failureCount(queryId: string): number {
    return this.failures.get(queryId) ?? 0;
  }

  /** Distinct queries with at least one qualified match. */
  productiveQueryIds(): Set<string> {
    const out = new Set<string>();
    for (const [id, rec] of this.records) {
      if (rec.qualifiedMatches > 0) out.add(id);
    }
    return out;
  }

  /** Overall stats across all queries. */
  summary(): {
    totalQueries: number;
    totalNewCandidates: number;
    totalQualified: number;
    totalEstimatedCostUsd: number;
    averageScore: number;
  } {
    let totalNew = 0;
    let totalQualified = 0;
    let totalCost = 0;
    let scoreWeighted = 0;
    let scoreCount = 0;
    for (const rec of this.records.values()) {
      totalNew += rec.newCandidates;
      totalQualified += rec.qualifiedMatches;
      totalCost += rec.estimatedCostUsd;
      if (rec.qualifiedMatches > 0) {
        scoreWeighted += rec.averageMatchScore * rec.qualifiedMatches;
        scoreCount += rec.qualifiedMatches;
      }
    }
    return {
      totalQueries: this.records.size,
      totalNewCandidates: totalNew,
      totalQualified,
      totalEstimatedCostUsd: totalCost,
      averageScore: scoreCount > 0 ? Math.round(scoreWeighted / scoreCount) : 0,
    };
  }

  clear(): void {
    this.records.clear();
    this.failures.clear();
  }

  private weightedAverage(prev: QueryExecutionRecord, next: QueryExecutionRecord): number {
    const prevCount = prev.qualifiedMatches || 1;
    const nextCount = next.qualifiedMatches || 1;
    const total = prevCount + nextCount;
    return Math.round((prev.averageMatchScore * prevCount + next.averageMatchScore * nextCount) / total);
  }
}

export function createQueryStore(): QueryStore {
  return new QueryStore();
}