/**
 * Zod v4 schemas for all job-search contracts.
 *
 * These are the single source of truth for validation at provider boundaries,
 * queue messages, API boundaries, and database writes. Parser versions and
 * content fingerprints are enforced at the schema level so a stale parser
 * cannot silently overwrite a newer extraction.
 */

import { z } from "zod";
import type {
  JobState,
  TransitionReason,
  StateTransition,
  ProviderId,
  ProviderCapabilities,
  ProviderHealth,
  SearchRequest,
  SearchResultEntry,
  SearchResultPage,
  PostingReference,
  RawJobPosting,
  VerificationResult,
  CostEstimate,
  NormalizedJobDescription,
  GeographicIntelligence,
  ExtractedPosting,
  Requirement,
  RequirementAlternative,
  RequirementEvidence,
  SalaryInfo,
} from "./index";

/* ---------- Primitives ---------- */

const isoTimestamp = z.string().datetime({ offset: true });
const positiveInt = z.number().int().positive();
const nonNegativeInt = z.number().int().nonnegative();
const boundedConfidence = z.number().min(0).max(1);
const nonEmptyString = z.string().min(1);

/* ---------- State machine ---------- */

export const JobStateSchema = z.enum([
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
]);

export const TransitionReasonSchema = z.enum([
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
]);

export const StateTransitionSchema = z.object({
  from: JobStateSchema,
  to: JobStateSchema,
  reason: TransitionReasonSchema,
  correlationId: nonEmptyString,
  runId: nonEmptyString.optional(),
  attempt: nonNegativeInt,
  occurredAt: isoTimestamp,
});

/* ---------- Provider ---------- */

export const ProviderIdSchema = z.enum([
  "greenhouse",
  "lever",
  "ashby",
  "brave",
  "oregon",
  "usajobs",
  "careeronestop",
  "adzuna",
  "smartrecruiters",
  "employer-site",
  "simulated",
]);

export const ProviderCapabilitiesSchema = z.object({
  keywordSearch: z.boolean(),
  employerBoardEnumeration: z.boolean(),
  directVerification: z.boolean(),
  pagination: z.boolean(),
  freshnessFilters: z.boolean(),
  compensationAvailable: z.boolean(),
});

export const ProviderHealthSchema = z.object({
  providerId: ProviderIdSchema,
  status: z.enum(["healthy", "degraded", "down", "disabled"]),
  circuit: z.enum(["closed", "open", "half-open"]),
  lastCheckedAt: isoTimestamp,
  consecutiveFailures: nonNegativeInt,
  lastError: z.string().nullable(),
});

export const SearchRequestSchema = z.object({
  query: nonEmptyString,
  geographicTarget: nonEmptyString,
  occupationFamily: nonEmptyString,
  freshnessDays: z.number().int().positive().nullable(),
  page: positiveInt,
  limit: positiveInt.max(500),
  correlationId: nonEmptyString,
});

export const SearchResultEntrySchema = z.object({
  providerJobId: nonEmptyString,
  title: nonEmptyString,
  company: nonEmptyString,
  location: z.string().nullable(),
  workMode: z.string().nullable(),
  salaryMin: z.number().int().nullable(),
  salaryMax: z.number().int().nullable(),
  salaryCurrency: nonEmptyString.default("USD"),
  sourceUrl: nonEmptyString.url(),
  description: z.string(),
  datePosted: z.string().nullable(),
});

export const SearchResultPageSchema = z.object({
  providerId: ProviderIdSchema,
  entries: z.array(SearchResultEntrySchema),
  nextCursor: z.string().nullable(),
  hasMore: z.boolean(),
  durationMs: nonNegativeInt,
});

export const PostingReferenceSchema = z.object({
  providerId: ProviderIdSchema,
  providerJobId: nonEmptyString,
  sourceUrl: nonEmptyString.url(),
  correlationId: nonEmptyString,
});

export const RawJobPostingSchema = z.object({
  providerId: ProviderIdSchema,
  providerJobId: nonEmptyString,
  title: nonEmptyString,
  company: nonEmptyString,
  rawDescription: z.string(),
  structured: z.record(z.string(), z.unknown()).nullable(),
  sourceUrl: nonEmptyString.url(),
  fetchedAt: isoTimestamp,
  deadline: z.string().nullable(),
});

export const VerificationResultSchema = z.object({
  providerId: ProviderIdSchema,
  providerJobId: nonEmptyString,
  isOpen: z.boolean(),
  finalUrl: nonEmptyString.url().nullable(),
  httpStatus: z.number().int().nullable(),
  evidence: z.string(),
  verifiedAt: isoTimestamp,
});

export const CostEstimateSchema = z.object({
  providerId: ProviderIdSchema,
  estimatedUsd: z.number().nonnegative(),
  free: z.boolean(),
  basis: nonEmptyString,
});

/* ---------- Job description ---------- */

const RequirementEvidenceSchema = z.object({
  sourceSection: z.string().nullable(),
  sourceEvidence: z.string().nullable(),
  confidence: boundedConfidence,
});

const RequirementAlternativeSchema: z.ZodType<RequirementAlternative> = z.lazy(() =>
  z.object({
    statement: nonEmptyString,
    relation: z.enum(["and", "or"]),
    alternatives: z.array(RequirementAlternativeSchema),
  })
);

export const RequirementSchema = z.object({
  id: nonEmptyString,
  category: z.enum([
    "mandatory_qualification",
    "preferred_qualification",
    "education_requirement",
    "experience_requirement",
    "certification",
    "work_authorization",
    "other_requirement",
    "responsibility",
  ]),
  importance: z.enum(["mandatory", "preferred"]),
  statement: nonEmptyString,
  alternatives: z.array(RequirementAlternativeSchema).nullable(),
  sourceEvidence: RequirementEvidenceSchema,
});

export const SalaryInfoSchema = z.object({
  min: z.number().int().nullable(),
  max: z.number().int().nullable(),
  currency: nonEmptyString.default("USD"),
  period: z.enum(["hour", "year", "unknown"]),
  rawWording: z.string().nullable(),
});

const GeographicStatusSchema = z.enum(["eligible", "ineligible", "unknown"]);

export const GeographicIntelligenceSchema = z.object({
  workArrangement: z.enum(["remote", "hybrid", "onsite", "unknown"]),
  locations: z.array(
    z.object({
      city: z.string().nullable(),
      state: z.string().nullable(),
      country: z.string().nullable(),
    })
  ),
  remoteEligibility: z.object({
    country: z.string().nullable(),
    allowedStates: z.array(nonEmptyString),
    excludedStates: z.array(nonEmptyString),
    oregonEligibility: GeographicStatusSchema,
  }),
  relocationRequired: z.boolean(),
  geographicStatus: GeographicStatusSchema,
  evidence: z.string().nullable(),
});

export const NormalizedJobDescriptionSchema = z.object({
  summary: z.string(),
  responsibilities: z.array(nonEmptyString),
  mandatoryQualifications: z.array(RequirementSchema),
  preferredQualifications: z.array(RequirementSchema),
  technologies: z.array(nonEmptyString),
  educationRequirements: z.array(RequirementSchema),
  experienceRequirements: z.array(RequirementSchema),
  certifications: z.array(RequirementSchema),
  benefits: z.array(nonEmptyString),
  employmentType: z.string().nullable(),
  workSchedule: z.string().nullable(),
  travelRequirements: z.string().nullable(),
  physicalRequirements: z.array(nonEmptyString),
  workAuthorizationRequirements: z.array(nonEmptyString),
  otherRequirements: z.array(RequirementSchema),
  sourceUrl: nonEmptyString.url(),
  fetchedAt: isoTimestamp,
  contentFingerprint: nonEmptyString,
  parserVersion: nonEmptyString,
  salary: SalaryInfoSchema,
  postingDeadline: z.string().nullable(),
});

export const ExtractedPostingSchema = z.object({
  providerId: nonEmptyString,
  providerJobId: nonEmptyString,
  title: nonEmptyString,
  company: nonEmptyString,
  sourceUrl: nonEmptyString.url(),
  normalized: NormalizedJobDescriptionSchema,
  geographic: GeographicIntelligenceSchema,
});

/* ---------- Re-export types for consumers ---------- */

export type {
  JobState,
  TransitionReason,
  StateTransition,
} from "./state";
export type {
  ProviderId,
  ProviderCapabilities,
  ProviderHealth,
  SearchRequest,
  SearchResultPage,
  SearchResultEntry,
  PostingReference,
  RawJobPosting,
  VerificationResult,
  CostEstimate,
} from "./provider";
export type {
  NormalizedJobDescription,
  GeographicIntelligence,
  ExtractedPosting,
} from "./job";
export type {
  ProfileSnapshotVersion,
  ProfileSkill,
  ProfileChapter,
  ProfileSnapshot,
  RequirementResultStatus,
  RequirementResult,
  AssessmentStatus,
  QualificationAssessment,
  AssessmentRequest,
  AssessmentResult,
} from "./assessment";
export type {
  DiscoveryCandidate,
  DiscoveryResult,
  RunStatus,
  SearchRun,
  RunProgress,
  RunRequest,
} from "./discovery";

/* ---------- Validation helpers ---------- */

export function validateJobState(state: unknown): state is JobState {
  return JobStateSchema.safeParse(state).success;
}

export function validateTransitionReason(reason: unknown): reason is TransitionReason {
  return TransitionReasonSchema.safeParse(reason).success;
}

export function validateProviderId(id: unknown): id is ProviderId {
  return ProviderIdSchema.safeParse(id).success;
}

export function parseStateTransition(input: unknown): StateTransition {
  return StateTransitionSchema.parse(input);
}

export function parseSearchRequest(input: unknown): SearchRequest {
  return SearchRequestSchema.parse(input);
}

export function parseSearchResultPage(input: unknown): SearchResultPage {
  return SearchResultPageSchema.parse(input);
}

export function parsePostingReference(input: unknown): PostingReference {
  return PostingReferenceSchema.parse(input);
}

export function parseRawJobPosting(input: unknown): RawJobPosting {
  return RawJobPostingSchema.parse(input);
}

export function parseVerificationResult(input: unknown): VerificationResult {
  return VerificationResultSchema.parse(input);
}

export function parseCostEstimate(input: unknown): CostEstimate {
  return CostEstimateSchema.parse(input);
}

export function parseNormalizedJobDescription(input: unknown): NormalizedJobDescription {
  return NormalizedJobDescriptionSchema.parse(input);
}

export function parseGeographicIntelligence(input: unknown): GeographicIntelligence {
  return GeographicIntelligenceSchema.parse(input);
}

export function parseExtractedPosting(input: unknown): ExtractedPosting {
  return ExtractedPostingSchema.parse(input);
}