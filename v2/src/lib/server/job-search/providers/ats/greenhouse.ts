/**
 * Greenhouse ATS adapter (Epic 5).
 *
 * Uses Greenhouse's public boards API:
 *   GET https://boards-api.greenhouse.io/v1/boards/{boardToken}/jobs?per_page={n}&page={n}
 *
 * Each posting carries the full HTML description in its `content` field, so
 * fetchPosting reads that directly rather than re-scraping the rendered page.
 * Posting URLs use the canonical Greenhouse path:
 *   https://boards.greenhouse.io/{boardToken}/jobs/{postingId}
 */

import type {
  JobSearchProvider,
  PostingReference,
  RawJobPosting,
  SearchRequest,
  SearchResultEntry,
  SearchResultPage,
  VerificationResult,
} from "../../contracts/provider";
import type { ProviderId } from "../../contracts/provider";
import { BaseJobSearchProvider } from "../base";
import { JobSearchError, providerUnsupportedOperation } from "../../errors";
import { assertSafeUrl, createHttpClient, type FetchResult, decodeBody } from "../../network/http-client";
import { createRateLimiter } from "../../network/rate-limiter";

export const GREENHOUSE_BOARD_API_BASE = "https://boards-api.greenhouse.io/v1/boards";
export const GREENHOUSE_JOB_BASE = "https://boards.greenhouse.io";

export type GreenhousePosting = {
  id: number;
  title: string;
  company_name: string;
  location: { title: string; location_type: string } | null;
  absolute_url: string;
  posted_at: string | null;
  salary_ranges: Array<{ range: { min_value: number; max_value: number; currency: string } }> | null;
  content: string;
};

export type GreenhouseBoardJobsResponse = {
  jobs: GreenhousePosting[];
  meta?: { total: number };
};

export type GreenhouseProviderOptions = {
  boardToken: string;
  /** Per-page size when enumerating the board. */
  perPage?: number;
  /** Maximum pages to enumerate. Defaults to 10 (1000 postings). */
  maxPages?: number;
  http?: ReturnType<typeof createHttpClient>;
  rateLimiter?: ReturnType<typeof createRateLimiter>;
};

export class GreenhouseJobSearchProvider extends BaseJobSearchProvider implements JobSearchProvider {
  public readonly id: ProviderId = "greenhouse";
  public readonly name = "Greenhouse";

  private readonly http: ReturnType<typeof createHttpClient>;
  private readonly rateLimiter: ReturnType<typeof createRateLimiter>;
  private readonly boardToken: string;
  private readonly perPage: number;
  private readonly maxPages: number;

  constructor(options: GreenhouseProviderOptions) {
    super();
    this.boardToken = options.boardToken;
    this.perPage = options.perPage ?? 100;
    this.maxPages = options.maxPages ?? 10;
    this.http = options.http ?? createHttpClient();
    this.rateLimiter = options.rateLimiter ?? createRateLimiter({ maxRequests: 10, windowMs: 60_000 });
  }

  capabilities(): {
    keywordSearch: boolean;
    employerBoardEnumeration: boolean;
    directVerification: boolean;
    pagination: boolean;
    freshnessFilters: boolean;
    compensationAvailable: boolean;
  } {
    return {
      keywordSearch: false, // board jobs API has no keyword filter; search is done by the orchestrator against the full enumeration
      employerBoardEnumeration: true,
      directVerification: true,
      pagination: true,
      freshnessFilters: false,
      compensationAvailable: true,
    };
  }

  async healthCheck() {
    try {
      const page = await this.fetchBoardJobs(1);
      if (!Array.isArray(page.jobs)) throw new JobSearchError("PROVIDER_MALFORMED_RESPONSE", "Greenhouse board response missing jobs array");
      this.recordSuccess();
      return {
        providerId: this.id,
        status: "healthy" as const,
        circuit: this.circuit,
        lastCheckedAt: new Date().toISOString(),
        consecutiveFailures: this.consecutiveFailures,
        lastError: null,
      };
    } catch (error) {
      this.recordFailure(null);
      return {
        providerId: this.id,
        status: "down" as const,
        circuit: this.circuit,
        lastCheckedAt: new Date().toISOString(),
        consecutiveFailures: this.consecutiveFailures,
        lastError: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async rawSearch(request: SearchRequest): Promise<SearchResultPage> {
    const start = Date.now();
    const entries: SearchResultEntry[] = [];
    let page = 1;
    let fetched = 0;
    while (page <= this.maxPages) {
      const body = await this.fetchBoardJobs(page);
      for (const job of body.jobs) {
        entries.push(this.normalize(job));
        fetched += 1;
      }
      if (body.jobs.length < this.perPage || page >= this.maxPages) break;
      page += 1;
    }
    return {
      providerId: this.id,
      entries,
      nextCursor: page < this.maxPages ? String(page + 1) : null,
      hasMore: page < this.maxPages,
      durationMs: Date.now() - start,
    };
  }

  async rawFetchPosting(reference: PostingReference): Promise<RawJobPosting> {
    const postingId = this.extractPostingId(reference.providerJobId);
    const body = await this.fetchBoardJobs(1);
    const posting = body.jobs.find((job) => String(job.id) === postingId);
    if (!posting) {
      throw new JobSearchError("CANDIDATE_NOT_FOUND", `Greenhouse posting ${postingId} not found on board ${this.boardToken}`, { correlationId: reference.correlationId });
    }
    return {
      providerId: this.id,
      providerJobId: reference.providerJobId,
      title: posting.title,
      company: posting.company_name,
      rawDescription: posting.content,
      structured: null,
      sourceUrl: posting.absolute_url,
      fetchedAt: new Date().toISOString(),
      deadline: null,
    };
  }

  async rawVerifyPosting(reference: PostingReference): Promise<VerificationResult> {
    const postingId = this.extractPostingId(reference.providerJobId);
    const page = await this.fetchBoardJobs(1);
    const posting = page.jobs.find((job) => String(job.id) === postingId);
    if (posting) {
      return {
        providerId: this.id,
        providerJobId: reference.providerJobId,
        isOpen: true,
        finalUrl: posting.absolute_url,
        httpStatus: 200,
        evidence: `Greenhouse board ${this.boardToken} lists posting ${postingId}.`,
        verifiedAt: new Date().toISOString(),
      };
    }
    return {
      providerId: this.id,
      providerJobId: reference.providerJobId,
      isOpen: false,
      finalUrl: null,
      httpStatus: 404,
      evidence: `Greenhouse board ${this.boardToken} no longer lists posting ${postingId}.`,
      verifiedAt: new Date().toISOString(),
    };
  }

  /* ---------- Internals ---------- */

  private extractPostingId(providerJobId: string): string {
    const match = providerJobId.match(/(?:^|\/)(\d+)$/);
    if (!match) {
      throw new JobSearchError("CANDIDATE_NOT_FOUND", `Unparseable Greenhouse job id: ${providerJobId}`, { isTerminal: true });
    }
    return match[1];
  }

  private async httpFetch(rawUrl: string, correlationId: string | null): Promise<FetchResult> {
    const url = assertSafeUrl(rawUrl, true, correlationId).toString();
    const decision = this.rateLimiter.tryAcquire("boards-api.greenhouse.io");
    if (!decision.allowed) {
      throw new JobSearchError("PROVIDER_RATE_LIMITED", "Greenhouse rate limit hit", {
        correlationId,
        context: { retryAfterMs: decision.retryAfterMs },
      });
    }
    const result = await this.http.fetch(url, { correlationId, method: "GET" });
    if (result.status < 200 || result.status >= 300) {
      throw new JobSearchError("PROVIDER_UNAVAILABLE", `Greenhouse fetch returned HTTP ${result.status}`, { correlationId });
    }
    return result;
  }

  private async fetchBoardJobs(page: number): Promise<GreenhouseBoardJobsResponse> {
    const url = `${GREENHOUSE_BOARD_API_BASE}/${this.boardToken}/jobs?per_page=${this.perPage}&page=${page}`;
    const result = await this.httpFetch(url, null);
    let payload: GreenhouseBoardJobsResponse;
    try {
      payload = JSON.parse(decodeBody(result.body)) as GreenhouseBoardJobsResponse;
    } catch {
      throw new JobSearchError("PROVIDER_MALFORMED_RESPONSE", "Greenhouse board response is not valid JSON", { context: { boardToken: this.boardToken } });
    }
    if (!Array.isArray(payload.jobs)) {
      throw new JobSearchError("PROVIDER_MALFORMED_RESPONSE", "Greenhouse board response missing jobs array", { context: { boardToken: this.boardToken } });
    }
    return payload;
  }

  private normalize(posting: GreenhousePosting): SearchResultEntry {
    const sourceUrl = posting.absolute_url ?? `${GREENHOUSE_JOB_BASE}/${this.boardToken}/jobs/${posting.id}`;
    const salary = posting.salary_ranges?.[0]?.range;
    const locationType = posting.location?.location_type ?? "";
    const workMode = locationType === "remote" ? "remote" : locationType === "onsite" ? "onsite" : locationType === "hybrid" ? "hybrid" : null;
    return {
      providerJobId: `${this.boardToken}/${posting.id}`,
      title: posting.title,
      company: posting.company_name,
      location: posting.location?.title ?? null,
      workMode,
      salaryMin: salary?.min_value ?? null,
      salaryMax: salary?.max_value ?? null,
      salaryCurrency: salary?.currency ?? "USD",
      sourceUrl,
      description: posting.content,
      datePosted: posting.posted_at,
    };
  }
}

export function createGreenhouseProvider(options: GreenhouseProviderOptions): GreenhouseJobSearchProvider {
  return new GreenhouseJobSearchProvider(options);
}