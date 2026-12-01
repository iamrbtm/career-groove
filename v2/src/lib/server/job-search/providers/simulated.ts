/**
 * Simulated job-search provider.
 *
 * Epic 1 acceptance criterion: proves the shared JobSearchProvider interface
 * works end-to-end without hitting any real network. It serves a static set
 * of seed listings across multiple occupation families and geographic
 * targets, supports verification (open/closed/expired), and exposes
 * capabilities/cost/health like a real adapter. Used by unit tests and local
 * development until real providers are wired up in Epics 4+.
 */

import type {
  ProviderId,
  ProviderCapabilities,
  ProviderHealth,
  JobSearchProvider,
  SearchRequest,
  SearchResultPage,
  PostingReference,
  RawJobPosting,
  VerificationResult,
  CostEstimate,
  SearchResultEntry,
} from "../contracts/provider";
import type { JobState } from "../contracts/state";
import { providerUnsupportedOperation } from "../errors";
import { BaseJobSearchProvider } from "./base";

export const SIMULATED_PROVIDER_ID: ProviderId = "simulated";

const SEED_LISTINGS: ReadonlyArray<SearchResultEntry & { state: JobState }> = Object.freeze([
  {
    providerJobId: "sim-greenhouse-eng-001",
    title: "Senior Software Engineer",
    company: "Greenhouse Inc.",
    location: "Portland, OR",
    workMode: "hybrid",
    salaryMin: 130000,
    salaryMax: 170000,
    salaryCurrency: "USD",
    sourceUrl: "https://greenhouse.example.com/jobs/001",
    description: "Build backend services using Node.js and TypeScript.",
    datePosted: "2026-11-20T00:00:00Z",
    state: "VERIFIED_OPEN",
  },
  {
    providerJobId: "sim-lever-cs-002",
    title: "Customer Support Specialist",
    company: "Lever Labs",
    location: "Seattle, WA",
    workMode: "remote",
    salaryMin: 55000,
    salaryMax: 75000,
    salaryCurrency: "USD",
    sourceUrl: "https://lever.example.com/jobs/002",
    description: "Respond to customer tickets and troubleshoot issues.",
    datePosted: "2026-11-18T00:00:00Z",
    state: "VERIFIED_OPEN",
  },
  {
    providerJobId: "sim-ashby-da-003",
    title: "Data Analyst",
    company: "Ashby Analytics",
    location: "Remote (US)",
    workMode: "remote",
    salaryMin: 80000,
    salaryMax: 110000,
    salaryCurrency: "USD",
    sourceUrl: "https://ashby.example.com/jobs/003",
    description: "Analyze product usage data with SQL and Tableau.",
    datePosted: "2026-11-15T00:00:00Z",
    state: "CLOSED",
  },
  {
    providerJobId: "sim-brave-frontend-004",
    title: "Frontend Engineer",
    company: "Brave Web",
    location: "Remote (US)",
    workMode: "remote",
    salaryMin: 100000,
    salaryMax: 140000,
    salaryCurrency: "USD",
    sourceUrl: "https://brave.example.com/jobs/004",
    description: "Build React frontend applications.",
    datePosted: "2026-11-22T00:00:00Z",
    state: "VERIFIED_OPEN",
  },
  {
    providerJobId: "sim-oregon-gov-005",
    title: "IT Support Technician",
    company: "State of Oregon",
    location: "Salem, OR",
    workMode: "onsite",
    salaryMin: 60000,
    salaryMax: 75000,
    salaryCurrency: "USD",
    sourceUrl: "https://oregon.example.gov/jobs/005",
    description: "Provide desktop support for state employees.",
    datePosted: "2026-11-10T00:00:00Z",
    state: "VERIFIED_OPEN",
  },
  {
    providerJobId: "sim-usajobs-analyst-006",
    title: "Policy Analyst",
    company: "USAGov Jobs",
    location: "Washington, DC",
    workMode: "hybrid",
    salaryMin: 85000,
    salaryMax: 120000,
    salaryCurrency: "USD",
    sourceUrl: "https://usajobs.example.gov/jobs/006",
    description: "Analyze federal policy and write recommendations.",
    datePosted: "2026-11-12T00:00:00Z",
    state: "EXPIRED",
  },
  {
    providerJobId: "sim-smartrecruiter-eng-007",
    title: "DevOps Engineer",
    company: "SmartRecruiters Corp",
    location: "Remote (US)",
    workMode: "remote",
    salaryMin: 120000,
    salaryMax: 160000,
    salaryCurrency: "USD",
    sourceUrl: "https://smartrecruiters.example.com/jobs/007",
    description: "Manage CI/CD pipelines and cloud infrastructure.",
    datePosted: "2026-11-19T00:00:00Z",
    state: "VERIFIED_OPEN",
  },
  {
    providerJobId: "sim-employer-site-retail-008",
    title: "Retail Associate",
    company: "Employer Site Co.",
    location: "Portland, OR",
    workMode: "onsite",
    salaryMin: 40000,
    salaryMax: 48000,
    salaryCurrency: "USD",
    sourceUrl: "https://employersite.example.com/jobs/008",
    description: "Assist customers in-store.",
    datePosted: "2026-11-05T00:00:00Z",
    state: "EXPIRED",
  },
] as const);

/** Map from providerJobId -> JobState for verification simulation. */
const STATE_MAP: ReadonlyMap<string, JobState> = new Map(
  SEED_LISTINGS.map((l) => [l.providerJobId, l.state])
);

/** Occupation family attribution for simulated listings. */
const FAMILY_MAP: ReadonlyMap<string, string> = new Map([
  ["sim-greenhouse-eng-001", "technical"],
  ["sim-lever-cs-002", "support"],
  ["sim-ashby-da-003", "analysis"],
  ["sim-brave-frontend-004", "technical"],
  ["sim-oregon-gov-005", "support"],
  ["sim-usajobs-analyst-006", "analysis"],
  ["sim-smartrecruiter-eng-007", "technical"],
  ["sim-employer-site-retail-008", "retail"],
]);

const PUBLISHER_LOGO_URL =
  "https://raw.githubusercontent.com/iamrbtm/career-groove/main/logo.png";

/** Capabilities advertised by the simulated provider. */
const CAPABILITIES: import("../contracts/provider").ProviderCapabilities = {
  keywordSearch: true,
  employerBoardEnumeration: false,
  directVerification: true,
  pagination: true,
  freshnessFilters: false,
  compensationAvailable: true,
};

/** Simulated provider cost model (all free for testing). */
const COST_MODEL = {
  perSearchUsd: 0,
  perFetchUsd: 0,
};

export class SimulatedJobSearchProvider extends BaseJobSearchProvider implements JobSearchProvider {
  public readonly id: ProviderId = SIMULATED_PROVIDER_ID;
  public readonly name = "Simulated Job Search Provider";

  capabilities() {
    return CAPABILITIES;
  }

  async healthCheck(): Promise<ProviderHealth> {
    return Promise.resolve({
      providerId: this.id,
      status: "healthy" as const,
      circuit: "closed" as const,
      lastCheckedAt: new Date().toISOString(),
      consecutiveFailures: 0,
      lastError: null,
    });
  }

  async estimateCost(_request: SearchRequest): Promise<CostEstimate> {
    return Promise.resolve({
      providerId: this.id,
      estimatedUsd: 0,
      free: true,
      basis: "simulated provider — free",
    });
  }

  protected async rawSearch(request: SearchRequest): Promise<SearchResultPage> {
    this.logger.info("simulated search", {
      providerId: this.id,
      correlationId: request.correlationId,
      query: request.query,
      geographicTarget: request.geographicTarget,
      occupationFamily: request.occupationFamily,
      phase: "search",
    });

    // Filter by geographic target: remote matches remote targets;
    // otherwise match location containing the target string (case-insensitive).
    const targetLower = request.geographicTarget.toLowerCase();
    let results = SEED_LISTINGS.filter((listing) => {
      if (targetLower.includes("remote")) {
        const workMode = listing.workMode?.toLowerCase() ?? "";
        return workMode.includes("remote") || workMode.includes("hybrid");
      }
      return Boolean(
        listing.location &&
          listing.location.toLowerCase().includes(targetLower)
      );
    });

    // Then filter by query keyword match on title/company/description.
    const queryLower = request.query.toLowerCase();
    results = results.filter(
      (listing) =>
        listing.title.toLowerCase().includes(queryLower) ||
        listing.company.toLowerCase().includes(queryLower) ||
        listing.description.toLowerCase().includes(queryLower)
    );

    // Page results.
    const page = Math.max(1, request.page);
    const limit = Math.min(50, Math.max(1, request.limit));
    const start = (page - 1) * limit;
    const entries = results.slice(start, start + limit);
    const hasMore = start + limit < results.length;

    return {
      providerId: this.id,
      entries,
      nextCursor: hasMore ? `${page + 1}` : null,
      hasMore,
      durationMs: 50,
    };
  }

  protected async rawFetchPosting(_reference: PostingReference): Promise<RawJobPosting> {
    throw providerUnsupportedOperation(this.id, "fetchPosting", null);
  }

  protected async rawVerifyPosting(reference: PostingReference): Promise<VerificationResult> {
    const listing = SEED_LISTINGS.find((l) => l.providerJobId === reference.providerJobId);
    const state = STATE_MAP.get(reference.providerJobId);

    const isOpen = state === "VERIFIED_OPEN";
    const finalUrl = isOpen ? listing?.sourceUrl ?? null : null;
    const httpStatus = isOpen ? 200 : 404;
    const evidence = `Simulated provider reports posting ${reference.providerJobId} is ${isOpen ? "open" : state}`;

    return {
      providerId: this.id,
      providerJobId: reference.providerJobId,
      isOpen,
      finalUrl,
      httpStatus,
      evidence,
      verifiedAt: new Date().toISOString(),
    };
  }
}

