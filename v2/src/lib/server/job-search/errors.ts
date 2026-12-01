/**
 * Typed error hierarchy for the job-search pipeline (plan Section 12).
 *
 * Every error is a subclass of JobSearchError carrying a stable error code,
 * HTTP status for API boundaries, correlation/run IDs for tracing, and
 * structured context for explainability. Workers and API routes can
 * pattern-match on `error.code` rather than parsing messages.
 */

import { type ZodIssue } from "zod";

export const ERROR_CODES = [
  // Provider / network
  "PROVIDER_UNAVAILABLE",
  "PROVIDER_RATE_LIMITED",
  "PROVIDER_AUTH_FAILED",
  "PROVIDER_QUOTA_EXCEEDED",
  "PROVIDER_MALFORMED_RESPONSE",
  "PROVIDER_UNSUPPORTED_OPERATION",
  // Validation / contracts
  "VALIDATION_FAILED",
  "CONTRACT_VIOLATION",
  "SCHEMA_VERSION_MISMATCH",
  // State machine
  "INVALID_STATE_TRANSITION",
  "STATE_CONFLICT",
  "TERMINAL_STATE_REACHED",
  // Discovery / dedupe
  "DUPLICATE_CANDIDATE",
  "CANDIDATE_NOT_FOUND",
  // Verification
  "VERIFICATION_FAILED",
  "POSTING_CLOSED",
  "POSTING_EXPIRED",
  "POSTING_REDIRECT_CHAIN_BROKEN",
  // Extraction
  "EXTRACTION_FAILED",
  "EXTRACTION_PARSER_ERROR",
  "CONTENT_FINGERPRINT_MISMATCH",
  // Eligibility / assessment
  "INELIGIBLE_GEOGRAPHY",
  "ELIGIBILITY_UNKNOWN",
  "ASSESSMENT_FAILED",
  "BELOW_THRESHOLD",
  "MANDATORY_REQUIREMENTS_NOT_MET",
  // Import
  "IMPORT_FAILED",
  "IMPORT_DUPLICATE",
  "DATABASE_CONSTRAINT_VIOLATION",
  // Notification
  "NOTIFICATION_FAILED",
  // Configuration / budgets
  "CONFIG_INVALID",
  "BUDGET_EXCEEDED",
  "FEATURE_DISABLED",
  // Generic
  "INTERNAL_ERROR",
  "TIMEOUT",
  "CANCELLED",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export class JobSearchError extends Error {
  public readonly code: ErrorCode;
  public readonly httpStatus: number;
  public readonly correlationId: string | null;
  public readonly runId: string | null;
  public readonly context: Record<string, unknown>;
  public readonly isRetryable: boolean;
  public readonly isTerminal: boolean;

  constructor(
    code: ErrorCode,
    message: string,
    options: {
      httpStatus?: number;
      correlationId?: string | null;
      runId?: string | null;
      context?: Record<string, unknown>;
      isRetryable?: boolean;
      isTerminal?: boolean;
      cause?: Error;
    } = {}
  ) {
    super(message);
    this.name = "JobSearchError";
    this.code = code;
    this.httpStatus = options.httpStatus ?? this.defaultHttpStatus(code);
    this.correlationId = options.correlationId ?? null;
    this.runId = options.runId ?? null;
    this.context = options.context ?? {};
    this.isRetryable = options.isRetryable ?? this.defaultRetryable(code);
    this.isTerminal = options.isTerminal ?? this.defaultTerminal(code);
    if (options.cause) this.cause = options.cause;
  }

  private defaultHttpStatus(code: ErrorCode): number {
    if (code.startsWith("PROVIDER_")) return 502;
    if (code.startsWith("VALIDATION_") || code === "CONTRACT_VIOLATION" || code === "SCHEMA_VERSION_MISMATCH") return 400;
    if (code === "INVALID_STATE_TRANSITION" || code === "STATE_CONFLICT" || code === "TERMINAL_STATE_REACHED") return 409;
    if (code === "DUPLICATE_CANDIDATE" || code === "IMPORT_DUPLICATE") return 409;
    if (code === "BUDGET_EXCEEDED") return 402;
    if (code === "FEATURE_DISABLED") return 403;
    if (code === "CANCELLED") return 499;
    if (code === "TIMEOUT") return 504;
    return 500;
  }

  private defaultRetryable(code: ErrorCode): boolean {
    const retryable: ErrorCode[] = [
      "PROVIDER_UNAVAILABLE",
      "PROVIDER_RATE_LIMITED",
      "PROVIDER_QUOTA_EXCEEDED",
      "VERIFICATION_FAILED",
      "EXTRACTION_FAILED",
      "ASSESSMENT_FAILED",
      "ELIGIBILITY_UNKNOWN",
      "IMPORT_FAILED",
      "NOTIFICATION_FAILED",
      "TIMEOUT",
      "INTERNAL_ERROR",
    ];
    return retryable.includes(code);
  }

  private defaultTerminal(code: ErrorCode): boolean {
    const terminal: ErrorCode[] = [
      "DUPLICATE_CANDIDATE",
      "POSTING_CLOSED",
      "POSTING_EXPIRED",
      "INELIGIBLE_GEOGRAPHY",
      "BELOW_THRESHOLD",
      "MANDATORY_REQUIREMENTS_NOT_MET",
      "IMPORT_DUPLICATE",
      "CANCELLED",
    ];
    return terminal.includes(code);
  }

  toJSON(): Record<string, unknown> {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      httpStatus: this.httpStatus,
      correlationId: this.correlationId,
      runId: this.runId,
      context: this.context,
      isRetryable: this.isRetryable,
      isTerminal: this.isTerminal,
      stack: this.stack,
    };
  }
}

/* ---------- Convenience constructors ---------- */

export function providerUnavailable(
  providerId: string,
  correlationId: string | null,
  cause?: Error
): JobSearchError {
  return new JobSearchError(
    "PROVIDER_UNAVAILABLE",
    `Provider ${providerId} is unavailable`,
    { correlationId, context: { providerId }, cause }
  );
}

export function providerRateLimited(
  providerId: string,
  retryAfterMs: number,
  correlationId: string | null
): JobSearchError {
  return new JobSearchError(
    "PROVIDER_RATE_LIMITED",
    `Provider ${providerId} rate limited; retry after ${retryAfterMs}ms`,
    { correlationId, context: { providerId, retryAfterMs }, isRetryable: true }
  );
}

export function providerAuthFailed(providerId: string, correlationId: string | null): JobSearchError {
  return new JobSearchError(
    "PROVIDER_AUTH_FAILED",
    `Provider ${providerId} authentication failed`,
    { correlationId, context: { providerId }, isTerminal: true }
  );
}

export function providerUnsupportedOperation(
  providerId: string,
  operation: string,
  correlationId: string | null
): JobSearchError {
  return new JobSearchError(
    "PROVIDER_UNSUPPORTED_OPERATION",
    `Provider ${providerId} does not support ${operation}`,
    { correlationId, context: { providerId, operation }, isTerminal: true }
  );
}

export function validationFailed(
  errors: ZodIssue[],
  correlationId: string | null
): JobSearchError {
  return new JobSearchError(
    "VALIDATION_FAILED",
    `Validation failed: ${errors.map((e) => e.message).join("; ")}`,
    { correlationId, context: { issues: errors }, isTerminal: true, httpStatus: 400 }
  );
}

export function invalidStateTransition(
  from: string,
  to: string,
  correlationId: string | null
): JobSearchError {
  return new JobSearchError(
    "INVALID_STATE_TRANSITION",
    `Invalid state transition from ${from} to ${to}`,
    { correlationId, context: { from, to }, isTerminal: true }
  );
}

export function duplicateCandidate(
  providerId: string,
  providerJobId: string,
  correlationId: string | null
): JobSearchError {
  return new JobSearchError(
    "DUPLICATE_CANDIDATE",
    `Duplicate candidate ${providerId}:${providerJobId}`,
    { correlationId, context: { providerId, providerJobId }, isTerminal: true }
  );
}

export function verificationFailed(
  providerId: string,
  providerJobId: string,
  reason: string,
  correlationId: string | null
): JobSearchError {
  return new JobSearchError(
    "VERIFICATION_FAILED",
    `Verification failed for ${providerId}:${providerJobId}: ${reason}`,
    { correlationId, context: { providerId, providerJobId, reason }, isRetryable: true }
  );
}

export function postingClosed(
  providerId: string,
  providerJobId: string,
  correlationId: string | null
): JobSearchError {
  return new JobSearchError(
    "POSTING_CLOSED",
    `Posting ${providerId}:${providerJobId} is closed`,
    { correlationId, context: { providerId, providerJobId }, isTerminal: true }
  );
}

export function postingExpired(
  providerId: string,
  providerJobId: string,
  correlationId: string | null
): JobSearchError {
  return new JobSearchError(
    "POSTING_EXPIRED",
    `Posting ${providerId}:${providerJobId} has expired`,
    { correlationId, context: { providerId, providerJobId }, isTerminal: true }
  );
}

export function extractionFailed(
  providerId: string,
  providerJobId: string,
  reason: string,
  correlationId: string | null,
  cause?: Error
): JobSearchError {
  return new JobSearchError(
    "EXTRACTION_FAILED",
    `Extraction failed for ${providerId}:${providerJobId}: ${reason}`,
    { correlationId, context: { providerId, providerJobId, reason }, cause, isRetryable: true }
  );
}

export function ineligibleGeography(
  providerId: string,
  providerJobId: string,
  evidence: string,
  correlationId: string | null
): JobSearchError {
  return new JobSearchError(
    "INELIGIBLE_GEOGRAPHY",
    `Posting ${providerId}:${providerJobId} is ineligible: ${evidence}`,
    { correlationId, context: { providerId, providerJobId, evidence }, isTerminal: true }
  );
}

export function belowThreshold(
  providerId: string,
  providerJobId: string,
  score: number,
  threshold: number,
  correlationId: string | null
): JobSearchError {
  return new JobSearchError(
    "BELOW_THRESHOLD",
    `Posting ${providerId}:${providerJobId} scored ${score} (threshold ${threshold})`,
    { correlationId, context: { providerId, providerJobId, score, threshold }, isTerminal: true }
  );
}

export function budgetExceeded(
  budgetType: string,
  limit: number,
  spent: number,
  correlationId: string | null
): JobSearchError {
  return new JobSearchError(
    "BUDGET_EXCEEDED",
    `${budgetType} budget exceeded: ${spent} / ${limit}`,
    { correlationId, context: { budgetType, limit, spent }, isTerminal: true, httpStatus: 402 }
  );
}

export function featureDisabled(
  feature: string,
  correlationId: string | null
): JobSearchError {
  return new JobSearchError(
    "FEATURE_DISABLED",
    `Feature ${feature} is disabled`,
    { correlationId, context: { feature }, isTerminal: true, httpStatus: 403 }
  );
}

export function internalError(
  message: string,
  correlationId: string | null,
  cause?: Error
): JobSearchError {
  return new JobSearchError(
    "INTERNAL_ERROR",
    message,
    { correlationId, cause, isRetryable: true }
  );
}

/* ---------- Type guard ---------- */

export function isJobSearchError(error: unknown): error is JobSearchError {
  return error instanceof JobSearchError;
}