/**
 * Feature flags and configuration for the job-search pipeline (plan Sections 5, 9).
 *
 * Config is stored in appSettings (v2) and migrated from the v1-era .env +
 * app/api/settings. Every flag has a default, a Zod schema, and a validator.
 * New flags must not silently default to "on"; they default to off or safe
 * values so that gatekeeping is explicit.
 */

import { z } from "zod";
import type { ZodOptional, ZodBoolean } from "zod";

import type { ProviderId } from "./contracts/provider";

/* ---------- Feature flags ---------- */

export const FEATURE_FLAGS = [
  "discover.enabled",
  "discover.geo.enabled",
  "discover.assessment.enabled",
  "discover.import.enabled",
  "discover.notification.enabled",
  "discover.dupeDetection.enabled",
  "discover.budget.enabled",
] as const;

/** Map of flag name -> boolean env var or Zod-validated config value. */
export type FeatureFlags = Record<(typeof FEATURE_FLAGS)[number], boolean>;

/** Default feature-flag values — all disabled until explicitly enabled. */
export const DEFAULT_FEATURE_FLAGS: FeatureFlags = {
  "discover.enabled": false,
  "discover.geo.enabled": false,
  "discover.assessment.enabled": false,
  "discover.import.enabled": false,
  "discover.notification.enabled": false,
  "discover.dupeDetection.enabled": false,
  "discover.budget.enabled": false,
};

/** Zod schema for the full feature-flags object (all keys optional with defaults). */
export const FeatureFlagsSchema = z.object(
  FEATURE_FLAGS.reduce(
    (acc, key) => ({ ...acc, [key]: z.boolean().optional() }),
    {} as Record<string, ZodOptional<ZodBoolean>>
  )
);

/** Parse and validate feature flags from a partial object; missing keys get defaults. */
export function parseFeatureFlags(
  raw: Partial<FeatureFlags>
): FeatureFlags {
  const parsed = FeatureFlagsSchema.parse(raw);
  return Object.fromEntries(
    Object.entries(DEFAULT_FEATURE_FLAGS).map(([key, defaultVal]) => [
      key,
      parsed[key as keyof FeatureFlags] ?? defaultVal,
    ])
  ) as FeatureFlags;
}

/* ---------- Budgets ---------- */

export type Budget = {
  /** Monthly cap in USD. 0 means "no cap". */
  monthlyCapUsd: number;
  /** Per-query ceiling in USD. 0 means "no per-query cap". */
  perQueryUsd: number;
  /** Current spend in this window (rolling from first fetch). */
  spentUsd: number;
  /** Reset window in days (30 = monthly). */
  resetDays: number;
};

export const DEFAULT_BUDGET: Budget = {
  monthlyCapUsd: 500,
  perQueryUsd: 0.5,
  spentUsd: 0,
  resetDays: 30,
};

export type BudgetStatus = {
  ok: boolean;
  /** How much remaining in this window. */
  remainingUsd: number;
  /** What % of monthly cap has been used. */
  pctUsed: number;
  /** How much would be spent on this query. */
  projectedPerQueryUsd: number;
};

/** Check remaining budget. Returns ok=false if any cap would be exceeded. */
export function checkBudget(
  budget: Budget,
  projectedUsd: number,
  flags: FeatureFlags
): BudgetStatus {
  const monthlyLimit = budget.monthlyCapUsd > 0 ? budget.monthlyCapUsd : Infinity;
  const perQueryLimit = budget.perQueryUsd > 0 ? budget.perQueryUsd : Infinity;
  const projectedSpent = budget.spentUsd + projectedUsd;

  let ok = true;
  if (monthlyLimit < Infinity && projectedSpent > monthlyLimit) {
    ok = false;
  }
  if (perQueryLimit < Infinity && projectedUsd > perQueryLimit) {
    ok = false;
  }

  const pctUsed = monthlyLimit < Infinity ? Math.round((budget.spentUsd / monthlyLimit) * 100) : 0;

  return {
    ok,
    remainingUsd: Math.max(0, monthlyLimit - projectedSpent),
    pctUsed,
    projectedPerQueryUsd: projectedUsd,
  };
}

/* ---------- Provider Configuration ---------- */

export type ProviderConfig = {
  providerId: ProviderId;
  /** Per-provider timeouts (ms). */
  timeouts: {
    /** Initial connect timeout. */
    connectMs: number;
    /** Request timeout (including redirects). */
    requestMs: number;
    /** Backoff multiplier for retries. */
    multiplier: number;
    /** Maximum retry backoff in ms. */
    maxMs: number;
  };
  /** Per-provider rate limits (requests per minute). */
  rateLimits: {
    /** Hard limit enforced by the adapter. */
    perMinute: number;
    /** Burst allowance. */
    burst: number;
  };
  /** Cost model: estimated cost per query in USD. */
  costModel: {
    /** Estimated cost per search request. */
    perSearchUsd: number;
    /** Estimated cost per posting fetch. */
    perFetchUsd: number;
  };
  /** Per-provider feature overrides (disable specific ops). */
  overrides?: {
    keywordSearch?: boolean;
    pagination?: boolean;
    compensationAvailable?: boolean;
  };
};

export const DEFAULT_PROVIDER_CONFIG: ProviderConfig = {
  providerId: "simulated",
  timeouts: {
    connectMs: 5000,
    requestMs: 15000,
    multiplier: 2,
    maxMs: 60000,
  },
  rateLimits: {
    perMinute: 60,
    burst: 10,
  },
  costModel: {
    perSearchUsd: 0.01,
    perFetchUsd: 0.005,
  },
};

export function mergeProviderConfig(
  base: ProviderConfig,
  overrides: Partial<ProviderConfig>
): ProviderConfig {
  return {
    providerId: base.providerId,
    timeouts: { ...base.timeouts, ...overrides.timeouts },
    rateLimits: { ...base.rateLimits, ...overrides.rateLimits },
    costModel: { ...base.costModel, ...overrides.costModel },
    overrides: overrides.overrides,
  };
}

/* ---------- Scheduling / Concurrency ---------- */

export type RunSchedulerConfig = {
  /** Max concurrent discovery runs per occupation family. */
  maxConcurrentPerFamily: number;
  /** Max total concurrent discovery runs across all families. */
  maxConcurrentTotal: number;
  /** Backoff multiplier between retry attempts. */
  retryBackoffMultiplier: number;
  /** Initial backoff in ms. */
  retryInitialBackoffMs: number;
  /** Max backoff in ms. */
  retryMaxBackoffMs: number;
  /** How long a posting stays in QUARANTINE before auto-reconsider (ms). */
  quarantineDurationMs: number;
};

export const DEFAULT_RUN_SCHEDULER_CONFIG: RunSchedulerConfig = {
  maxConcurrentPerFamily: 3,
  maxConcurrentTotal: 12,
  retryBackoffMultiplier: 2,
  retryInitialBackoffMs: 5000,
  retryMaxBackoffMs: 60000,
  quarantineDurationMs: 24 * 60 * 60 * 1000, // 24h
};

export function mergeSchedulerConfig(
  base: RunSchedulerConfig,
  overrides: Partial<RunSchedulerConfig>
): RunSchedulerConfig {
  return {
    ...base,
    ...overrides,
  };
}