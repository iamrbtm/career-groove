/**
 * Discovery and run contracts (plan Sections 4, 6, 8).
 */

import type { JobState } from "./state";

/* ---------- Discovery ---------- */

export type DiscoveryCandidate = {
  providerId: string;
  providerJobId: string;
  title: string;
  company: string;
  sourceUrl: string;
  occupationFamily: string;
  geographicTarget: string;
  discoveredAt: string;
  correlationId: string;
  runId: string | null;
  /** The JobState this candidate was created in. */
  state: JobState;
  /** True if this candidate is an exact re-discovery of an existing posting. */
  isRediscovery: boolean;
};

export type DiscoveryResult = {
  candidates: DiscoveryCandidate[];
  /** Correlation ID for the run that produced this result. */
  correlationId: string;
  runId: string | null;
  /** Total fetches performed across providers. */
  fetchCount: number;
  /** Total cost estimated in USD for these fetches. */
  estimatedCostUsd: number;
};

/* ---------- Run ---------- */

export type RunStatus = "queued" | "running" | "completed" | "failed" | "cancelled";

export type SearchRun = {
  id: string;
  /** Correlation ID grouping all tasks in this run. */
  correlationId: string;
  /** Occupation families targeted. */
  occupationFamilies: string[];
  /** Geographic targets queried. */
  geographicTargets: string[];
  status: RunStatus;
  startedAt: string | null;
  completedAt: string | null;
  /** Number of candidates discovered. */
  candidatesDiscovered: number;
  /** Number of candidates verified open. */
  candidatesVerified: number;
  /** Number of candidates qualified. */
  candidatesQualified: number;
  /** Number of candidates imported. */
  candidatesImported: number;
  /** Estimated total cost in USD. */
  estimatedCostUsd: number;
  /** Failure reason if status is "failed". */
  failureReason: string | null;
  /** Optional user-provided label. */
  label: string | null;
};

export type RunProgress = {
  runId: string;
  status: RunStatus;
  phase: "discover" | "verify" | "extract" | "assess" | "import" | "notify" | "complete";
  processed: number;
  total: number;
  qualified: number;
  imported: number;
  estimatedCostUsd: number;
};

/* ---------- Run create/request ---------- */

export type RunRequest = {
  correlationId: string;
  occupationFamilies: string[];
  geographicTargets: string[];
  label: string | null;
};