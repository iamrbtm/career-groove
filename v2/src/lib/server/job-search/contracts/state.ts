/**
 * Canonical state machine for a discovered posting (plan Section 8).
 *
 * This is the SINGLE source of truth for the pipeline state machine: the
 * state enum, legal transitions, terminal/retry/review semantics, transition
 * helpers, reconciliation, and transition emission. A posting advances through
 * the happy path below; every transition must be legal, persisted, and
 * reversible only through the alternate states. The database record stores
 * exactly one `job_state` column per posting. A worker may not arbitrarily
 * reset a posting to an earlier state — transitions must follow
 * LEGAL_TRANSITIONS and each must be persisted with a StateTransition record
 * (correlationId, runId, attempt, reason).
 */

export const JOB_STATES = [
  // Happy path
  "DISCOVERED",
  "NORMALIZED",
  "SOURCE_IDENTIFIED",
  "VERIFICATION_PENDING",
  "VERIFIED_OPEN",
  "EXTRACTION_PENDING",
  "EXTRACTED",
  "ELIGIBILITY_PENDING",
  "ASSESSMENT_PENDING",
  "QUALIFIED",
  "FINAL_VERIFICATION_PENDING",
  "IMPORT_PENDING",
  "IMPORTED",
  "NOTIFICATION_PENDING",
  "NOTIFIED",
  // Alternate / terminal / retry states
  "DUPLICATE",
  "INVESTIGATION_REQUIRED",
  "CLOSED",
  "EXPIRED",
  "INELIGIBLE",
  "ELIGIBILITY_UNKNOWN",
  "ASSESSMENT_FAILED",
  "BELOW_THRESHOLD",
  "RETRY_PENDING",
  "QUARANTINED",
] as const;

export type JobState = (typeof JOB_STATES)[number];

/** States from which a posting never advances again without new evidence. */
export const TERMINAL_STATES: ReadonlySet<JobState> = new Set<JobState>([
  "DUPLICATE",
  "CLOSED",
  "EXPIRED",
  "INELIGIBLE",
  "BELOW_THRESHOLD",
  "NOTIFIED",
]);

/** States that capture a transient failure and are retried by the scheduler. */
export const RETRYABLE_STATES: ReadonlySet<JobState> = new Set<JobState>([
  "RETRY_PENDING",
  "ASSESSMENT_FAILED",
  "ELIGIBILITY_UNKNOWN",
]);

/** States that require a human or independent-review decision. */
export const REVIEW_STATES: ReadonlySet<JobState> = new Set<JobState>([
  "INVESTIGATION_REQUIRED",
  "QUARANTINED",
]);

/**
 * Legal transitions. Keyed by source state. A state absent from this map has
 * no outgoing transitions (terminal).
 */
export const LEGAL_TRANSITIONS: Readonly<Record<JobState, readonly JobState[]>> = Object.freeze({
  DISCOVERED: ["NORMALIZED", "DUPLICATE", "QUARANTINED"],
  NORMALIZED: ["SOURCE_IDENTIFIED", "DUPLICATE", "QUARANTINED"],
  SOURCE_IDENTIFIED: ["VERIFICATION_PENDING", "INVESTIGATION_REQUIRED", "QUARANTINED"],
  VERIFICATION_PENDING: [
    "VERIFIED_OPEN",
    "CLOSED",
    "EXPIRED",
    "INVESTIGATION_REQUIRED",
    "RETRY_PENDING",
    "QUARANTINED",
  ],
  VERIFIED_OPEN: ["EXTRACTION_PENDING", "CLOSED", "EXPIRED", "RETRY_PENDING"],
  EXTRACTION_PENDING: ["EXTRACTED", "RETRY_PENDING", "QUARANTINED"],
  EXTRACTED: ["ELIGIBILITY_PENDING"],
  ELIGIBILITY_PENDING: ["ASSESSMENT_PENDING", "INELIGIBLE", "ELIGIBILITY_UNKNOWN", "RETRY_PENDING"],
  ASSESSMENT_PENDING: ["QUALIFIED", "BELOW_THRESHOLD", "ASSESSMENT_FAILED", "ELIGIBILITY_UNKNOWN", "QUARANTINED"],
  QUALIFIED: ["FINAL_VERIFICATION_PENDING"],
  FINAL_VERIFICATION_PENDING: [
    "IMPORT_PENDING",
    "CLOSED",
    "EXPIRED",
    "BELOW_THRESHOLD",
    "QUARANTINED",
    "RETRY_PENDING",
  ],
  IMPORT_PENDING: ["IMPORTED", "DUPLICATE", "RETRY_PENDING"],
  IMPORTED: ["NOTIFICATION_PENDING"],
  NOTIFICATION_PENDING: ["NOTIFIED", "RETRY_PENDING"],
  NOTIFIED: [],
  RETRY_PENDING: [
    "VERIFICATION_PENDING",
    "EXTRACTION_PENDING",
    "ELIGIBILITY_PENDING",
    "ASSESSMENT_PENDING",
    "FINAL_VERIFICATION_PENDING",
    "IMPORT_PENDING",
    "NOTIFICATION_PENDING",
    "CLOSED",
    "EXPIRED",
    "QUARANTINED",
  ],
  INVESTIGATION_REQUIRED: ["SOURCE_IDENTIFIED", "VERIFICATION_PENDING", "CLOSED", "EXPIRED", "QUARANTINED"],
  ASSESSMENT_FAILED: ["ASSESSMENT_PENDING", "QUARANTINED"],
  ELIGIBILITY_UNKNOWN: ["ELIGIBILITY_PENDING", "INELIGIBLE", "QUARANTINED"],
  DUPLICATE: [],
  CLOSED: [],
  EXPIRED: [],
  INELIGIBLE: [],
  BELOW_THRESHOLD: [],
  QUARANTINED: [
    "SOURCE_IDENTIFIED",
    "VERIFICATION_PENDING",
    "EXTRACTION_PENDING",
    "ASSESSMENT_PENDING",
  ],
} as Record<JobState, readonly JobState[]>);

/** Check whether `to` is a legal next state from `from`. */
export function canTransition(from: JobState, to: JobState): boolean {
  return LEGAL_TRANSITIONS[from]?.includes(to) ?? false;
}

/** Returns the set of legal next states from `from`. */
export function nextStates(from: JobState): ReadonlySet<JobState> {
  return new Set(LEGAL_TRANSITIONS[from] ?? []);
}

/** Check if a state is terminal (no outgoing transitions). */
export function isTerminal(state: JobState): boolean {
  return TERMINAL_STATES.has(state);
}

/** Check if a state is retryable (can be rescheduled). */
export function isRetryable(state: JobState): boolean {
  return RETRYABLE_STATES.has(state);
}

/** Check if a state requires human/review decision. */
export function requiresReview(state: JobState): boolean {
  return REVIEW_STATES.has(state);
}

/** Reason codes are persisted with every transition for explainability. */
export const TRANSITION_REASONS = [
  "normalized",
  "source_resolved",
  "verification_started",
  "posting_open",
  "posting_closed",
  "posting_expired",
  "extraction_started",
  "extraction_complete",
  "geography_eligible",
  "geography_ineligible",
  "geography_unknown",
  "assessment_started",
  "assessment_qualified",
  "assessment_below_threshold",
  "assessment_failed",
  "final_verification_passed",
  "final_verification_failed",
  "imported",
  "import_duplicate",
  "notified",
  "duplicate_detected",
  "investigation_required",
  "retry_scheduled",
  "quarantined",
] as const;

export type TransitionReason = (typeof TRANSITION_REASONS)[number];

export type StateTransition = {
  from: JobState;
  to: JobState;
  reason: TransitionReason;
  /** Correlation ID ties this transition to the run and task that caused it. */
  correlationId: string;
  runId?: string | null;
  attempt: number;
  occurredAt: string;
};

/**
 * Reconcile a posting's current state against its transition history.
 * Given the last N transition records, verify that each step is legal.
 * If any step is illegal, return the earliest violation with context.
 */
export function reconcileTransitions(
  history: readonly { from: JobState; to: JobState; reason: TransitionReason }[]
): { legal: boolean; firstViolation: { from: JobState; to: JobState; reason: TransitionReason } | null } {
  let prev: JobState | null = null;
  for (const { from, to, reason } of history) {
    if (prev !== null && from !== prev) {
      return { legal: false, firstViolation: { from, to, reason } };
    }
    prev = to;
    if (!canTransition(from, to)) {
      return { legal: false, firstViolation: { from, to, reason } };
    }
  }
  return { legal: true, firstViolation: null };
}

export type EmitTransitionOptions = {
  from: JobState;
  to: JobState;
  reason: TransitionReason;
  /** 1-based attempt number, increments on retry. */
  attempt: number;
  correlationId: string;
  runId?: string | null;
  occurredAt: string;
};

/** Result of attempting a transition — legal or reason code. */
export type TransitionResult =
  | { ok: true; transition: StateTransition }
  | { ok: false; reason: TransitionReason; currentState: JobState };

/** Attempt a state transition with full validation. */
export function attemptTransition(options: EmitTransitionOptions): TransitionResult {
  const { from, to, reason, attempt, correlationId, runId, occurredAt } = options;
  if (!canTransition(from, to)) {
    return { ok: false, reason, currentState: from };
  }
  const transition: StateTransition = {
    from,
    to,
    reason,
    correlationId,
    runId,
    attempt,
    occurredAt,
  };
  return { ok: true, transition };
}

/** Effect of reaching a terminal state: what actions are permitted. */
export const TERMINAL_ACTIONS: Readonly<Partial<Record<JobState, readonly string[]>>> = Object.freeze({
  DUPLICATE: ["archive", "inspect"],
  CLOSED: ["archive"],
  EXPIRED: ["archive"],
  INELIGIBLE: ["archive", "reopen_new_search"],
  BELOW_THRESHOLD: ["reassess_when_eligible"],
  NOTIFIED: ["archive", "reconsider"],
});

export function terminalActions(state: JobState): ReadonlyArray<string> {
  return TERMINAL_ACTIONS[state] ?? [];
}