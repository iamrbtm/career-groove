/**
 * Job-provider contracts (plan Section 4.2).
 *
 * Every discovery source is a `JobSearchProvider`. Adapters declare their
 * capabilities explicitly; unsupported operations return typed
 * `UnsupportedOperationError` rather than silently doing nothing. Each adapter
 * owns its own timeouts, rate limits, retry policy, circuit breaker, and cost
 * accounting — the network framework (Epic 4) supplies those primitives, but
 * the adapter wires them to its own endpoints.
 */

export type ProviderId =
  | "greenhouse"
  | "lever"
  | "ashby"
  | "brave"
  | "oregon"
  | "usajobs"
  | "careeronestop"
  | "adzuna"
  | "smartrecruiters"
  | "employer-site"
  | "simulated";

/** Which operations a provider can perform. */
export type ProviderCapabilities = {
  keywordSearch: boolean;
  employerBoardEnumeration: boolean;
  directVerification: boolean;
  pagination: boolean;
  freshnessFilters: boolean;
  compensationAvailable: boolean;
};

export type ProviderHealth = {
  providerId: ProviderId;
  status: "healthy" | "degraded" | "down" | "disabled";
  /** Circuit-breaker state, if the adapter uses one. */
  circuit: "closed" | "open" | "half-open";
  lastCheckedAt: string;
  consecutiveFailures: number;
  lastError: string | null;
};

/** What the orchestration layer asks a provider to find. */
export type SearchRequest = {
  query: string;
  /** Geographic target for this query (e.g. a polygon id or "remote-us"). */
  geographicTarget: string;
  /** Occupation family this query targets, for attribution. */
  occupationFamily: string;
  /** Freshness window in days; omitted means no freshness constraint. */
  freshnessDays: number | null;
  /** 1-based page cursor; providers that paginate use this. */
  page: number;
  /** Maximum results to return for this page. */
  limit: number;
  /** Correlation ID for the run this request belongs to. */
  correlationId: string;
};

/** A provider-normalized search result entry — not yet verified or enriched. */
export type SearchResultEntry = {
  /** Provider-scoped stable identity (e.g. board + requisition id). */
  providerJobId: string;
  title: string;
  company: string;
  location: string | null;
  workMode: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string;
  /** Canonical employer/ATS URL, or the best link the provider offers. */
  sourceUrl: string;
  /** Provider-specific summary/description, possibly truncated. */
  description: string;
  datePosted: string | null;
};

export type SearchResultPage = {
  providerId: ProviderId;
  entries: SearchResultEntry[];
  /** Opaque cursor for the next page, if any. */
  nextCursor: string | null;
  /** Whether the provider indicates more pages exist. */
  hasMore: boolean;
  /** Wall-clock fetch duration in ms. */
  durationMs: number;
};

/** A reference the orchestrator uses to fetch/verify one posting later. */
export type PostingReference = {
  providerId: ProviderId;
  providerJobId: string;
  /** Original link from the search result. */
  sourceUrl: string;
  /** Correlation ID for the run that produced the reference. */
  correlationId: string;
};

/** Raw posting as returned by a provider before normalization (plan Section 10). */
export type RawJobPosting = {
  providerId: ProviderId;
  providerJobId: string;
  title: string;
  company: string;
  /** Best structured or HTML description the provider exposes. */
  rawDescription: string;
  /** Structured fields if the provider returns them (e.g. JSON-LD JobPosting). */
  structured: Record<string, unknown> | null;
  sourceUrl: string;
  fetchedAt: string;
  /** Provider-declared posting deadline, if any. */
  deadline: string | null;
};

export type VerificationResult = {
  providerId: ProviderId;
  providerJobId: string;
  /** Whether the posting is currently open at its official/ATS source. */
  isOpen: boolean;
  /** Final direct employer/ATS URL (no tracking redirect). */
  finalUrl: string | null;
  /** HTTP status of the verification fetch. */
  httpStatus: number | null;
  /** Short human-readable evidence for the decision. */
  evidence: string;
  verifiedAt: string;
};

export type CostEstimate = {
  providerId: ProviderId;
  /** Estimated USD cost for the given request. */
  estimatedUsd: number;
  /** Whether this provider is free / no-cost. */
  free: boolean;
  /** Currency unit note (e.g. "per 1000 queries"). */
  basis: string;
};

export interface JobSearchProvider {
  readonly id: ProviderId;
  readonly name: string;
  capabilities(): ProviderCapabilities;
  healthCheck(): Promise<ProviderHealth>;
  search(request: SearchRequest): Promise<SearchResultPage>;
  fetchPosting(reference: PostingReference): Promise<RawJobPosting>;
  verifyPosting(reference: PostingReference): Promise<VerificationResult>;
  estimateCost(request: SearchRequest): Promise<CostEstimate>;
}