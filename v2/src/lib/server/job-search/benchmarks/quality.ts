/**
 * Benchmarking quality metrics (Epic 16).
 *
 * Computes deterministic quality metrics for the job-search pipeline:
 * qualification precision/recall, fit-score distribution, and per-provider
 * yield. All metrics are derived from persisted assessment and run data.
 *
 * No LLM is used — metrics are computed arithmetically from records.
 */

import type { QualificationAssessment } from "../contracts/assessment";
import type { SearchRun } from "../contracts/discovery";

export type QualityMetrics = {
  /** Number of assessments evaluated. */
  totalAssessments: number;
  /** Number assessed as qualified. */
  qualifiedCount: number;
  /** Number assessed as below_threshold. */
  belowThresholdCount: number;
  /** Number assessed as unknown/failed. */
  unknownCount: number;
  /** Qualification rate (qualified / total). */
  qualificationRate: number;
  /** Average fit score across all assessments. */
  averageFitScore: number;
  /** Median fit score. */
  medianFitScore: number;
  /** Fraction of mandatory requirements met across all assessments. */
  mandatoryMetRate: number;
};

/** Compute quality metrics from a set of assessments. */
export function computeQualityMetrics(assessments: readonly QualificationAssessment[]): QualityMetrics {
  const total = assessments.length;
  if (total === 0) {
    return {
      totalAssessments: 0,
      qualifiedCount: 0,
      belowThresholdCount: 0,
      unknownCount: 0,
      qualificationRate: 0,
      averageFitScore: 0,
      medianFitScore: 0,
      mandatoryMetRate: 0,
    };
  }

  let qualified = 0;
  let below = 0;
  let unknown = 0;
  let fitSum = 0;
  let mandatoryMetSum = 0;
  let mandatoryTotalSum = 0;
  const fitScores: number[] = [];

  for (const a of assessments) {
    if (a.status === "qualified") qualified += 1;
    else if (a.status === "below_threshold") below += 1;
    else unknown += 1;
    fitSum += a.fitScore;
    fitScores.push(a.fitScore);
    mandatoryMetSum += a.mandatoryMet;
    mandatoryTotalSum += a.mandatoryCount;
  }

  fitScores.sort((x, y) => x - y);
  const median = fitScores.length % 2 === 1
    ? fitScores[Math.floor(fitScores.length / 2)]
    : Math.round((fitScores[fitScores.length / 2 - 1] + fitScores[fitScores.length / 2]) / 2);

  return {
    totalAssessments: total,
    qualifiedCount: qualified,
    belowThresholdCount: below,
    unknownCount: unknown,
    qualificationRate: Math.round((qualified / total) * 100) / 100,
    averageFitScore: Math.round((fitSum / total) * 100) / 100,
    medianFitScore: median,
    mandatoryMetRate: mandatoryTotalSum > 0 ? Math.round((mandatoryMetSum / mandatoryTotalSum) * 100) / 100 : 0,
  };
}

export type ProviderYield = {
  providerId: string;
  runs: number;
  discovered: number;
  qualified: number;
  imported: number;
  /** Qualified per discovered (0..1). */
  yieldRate: number;
  /** Average cost per qualified candidate. */
  costPerQualified: number;
};

/** Compute per-provider yield from run records. */
export function computeProviderYield(runs: readonly SearchRun[]): ProviderYield[] {
  const byProvider = new Map<string, { runs: number; discovered: number; qualified: number; imported: number; cost: number }>();
  for (const run of runs) {
    const key = (run as { providerId?: string }).providerId ?? "unknown";
    const entry = byProvider.get(key) ?? { runs: 0, discovered: 0, qualified: 0, imported: 0, cost: 0 };
    entry.runs += 1;
    entry.discovered += run.candidatesDiscovered;
    entry.qualified += run.candidatesQualified;
    entry.imported += run.candidatesImported;
    entry.cost += run.estimatedCostUsd;
    byProvider.set(key, entry);
  }

  const out: ProviderYield[] = [];
  for (const [providerId, e] of byProvider) {
    out.push({
      providerId,
      runs: e.runs,
      discovered: e.discovered,
      qualified: e.qualified,
      imported: e.imported,
      yieldRate: e.discovered > 0 ? Math.round((e.qualified / e.discovered) * 100) / 100 : 0,
      costPerQualified: e.qualified > 0 ? Math.round((e.cost / e.qualified) * 100) / 100 : 0,
    });
  }
  return out;
}