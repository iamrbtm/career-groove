/**
 * Ashby ATS adapter (Epic 5).
 *
 * Uses Ashby's public job search API:
 *   GET https://jobs.ashbyhq.com/api/jobs?boardId={boardId}&search={search}&page={page}
 *
 * Each posting carries the structured fields Ashby exposes so fetchPosting
 * can read directly from the API response without rendering a page.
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
import { JobSearchError } from "../../errors";
import { assertSafeUrl, createHttpClient, type FetchResult, decodeBody } from "../../network/http-client";
import { createRateLimiter } from "../../network/rate-limiter";

export const ASHBY_JOB_API_BASE = "https://jobs.ashbyhq.com/api/jobs";
export const ASHBY_JOB_BASE = "https://jobs.ashbyhq.com";

export type AshbyPosting = {
  id: string;
  title: string;
  company: { name: string; logo_url: string } | null;
  location: { name: string; region: string } | null;
  employmentType: string;
  salaryRange?: { min: number; max: number; currency: string };
  description: string;
  slug: string;
};

export type AshbyBoardResponse = {
  data: {
    jobs: AshbyPosting[];
  };
};

export type AshbyProviderOptions = {
  boardId: string;
  perPage?: number;
  maxPages?: number;
  http?: ReturnType<typeof createHttpClient>;
  rateLimiter?: ReturnType<typeof createRateLimiter>;
};

export class AshbyJobSearchProvider extends BaseJobSearchProvider implements JobSearchProvider {
  public readonly id: ProviderId = "ashby";
  public readonly name = "Ashby";

  private readonly http: ReturnType<typeof createHttpClient>;
  private readonly rateLimiter: ReturnType<typeof createRateLimiter>;
  private readonly boardId: string;
  private readonly perPage: number;
  private readonly maxPages: number;

  constructor(options: AshbyProviderOptions) {
    super();
    this.boardId = options.boardId;
    this.perPage = options.perPage ?? 100;
    this.maxPages = options.maxPages ?? 5;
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
      keywordSearch: true,
      employerBoardEnumeration: true,
      directVerification: true,
      pagination: true,
      freshnessFilters: false,
      compensationAvailable: true,
    };
  }

  async healthCheck() {
    try {
      const _ = await this.fetchBoardJobs(1);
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
    while (page <= this.maxPages) {
      const body = await this.fetchBoardJobs(page);
      for (const job of body.data.jobs) {
        entries.push({
          providerJobId: job.id,
          title: job.title,
          company: job.company?.name ?? "",
          location: job.location?.name ?? null,
          workMode: job.employmentType === "remote" ? "remote" : job.employmentType === "hybrid" ? "hybrid" : job.employmentType === "full_time" ? "onsite" : job.employmentType ?? null,
          salaryMin: job.salaryRange?.min ?? null,
          salaryMax: job.salaryRange?.max ?? null,
          salaryCurrency: job.salaryRange?.currency ?? "USD",
          sourceUrl: `${ASHBY_JOB_BASE}/${job.slug}`,
          description: job.description,
          datePosted: null,
        });
      }
      if (body.data.jobs.length < this.perPage || page >= this.maxPages) break;
      page += 1;
    }
    return {
      providerId: this.id,
      entries,
      nextCursor: null,
      hasMore: false,
      durationMs: Date.now() - start,
    };
  }

  async rawFetchPosting(reference: PostingReference): Promise<RawJobPosting> {
    const postingId = reference.providerJobId;
    const body = await this.fetchBoardJobs(1);
    const posting = body.data.jobs.find((j) => j.id === postingId);
    if (!posting) {
      throw new JobSearchError("CANDIDATE_NOT_FOUND", `Ashby posting ${postingId} not found on board ${this.boardId}`, { correlationId: reference.correlationId });
    }
    return {
      providerId: this.id,
      providerJobId: postingId,
      title: posting.title,
      company: posting.company?.name ?? "",
      rawDescription: posting.description,
      structured: null,
      sourceUrl: `${ASHBY_JOB_BASE}/${posting.slug}`,
      fetchedAt: new Date().toISOString(),
      deadline: null,
    };
  }

  async rawVerifyPosting(reference: PostingReference): Promise<VerificationResult> {
    const postingId = reference.providerJobId;
    const body = await this.fetchBoardJobs(1);
    const posting = body.data.jobs.find((j) => j.id === postingId);
    if (posting) {
      return {
        providerId: this.id,
        providerJobId: postingId,
        isOpen: true,
        finalUrl: `${ASHBY_JOB_BASE}/${posting.slug}`,
        httpStatus: 200,
        evidence: `Ashby board ${this.boardId} lists posting ${postingId}.`,
        verifiedAt: new Date().toISOString(),
      };
    }
    return {
      providerId: this.id,
      providerJobId: postingId,
      isOpen: false,
      finalUrl: null,
      httpStatus: 404,
      evidence: `Ashby board ${this.boardId} no longer lists posting ${postingId}.`,
      verifiedAt: new Date().toISOString(),
    };
  }

  private async httpFetch(rawUrl: string, correlationId: string | null): Promise<FetchResult> {
    const url = assertSafeUrl(rawUrl, true, correlationId).toString();
    const decision = this.rateLimiter.tryAcquire("jobs.ashbyhq.com");
    if (!decision.allowed) {
      throw new JobSearchError("PROVIDER_RATE_LIMITED", "Ashby rate limit hit", {
        correlationId,
        context: { retryAfterMs: decision.retryAfterMs },
      });
    }
    const result = await this.http.fetch(url, { correlationId, method: "GET" });
    if (result.status < 200 || result.status >= 300) {
      throw new JobSearchError("PROVIDER_UNAVAILABLE", `Ashby fetch returned HTTP ${result.status}`, { correlationId });
    }
    return result;
  }

  private async fetchBoardJobs(page: number): Promise<AshbyBoardResponse> {
    const url = `${ASHBY_JOB_API_BASE}?boardId=${this.boardId}&page=${page}`;
    const result = await this.httpFetch(url, null);
    let payload: AshbyBoardResponse;
    try {
      payload = JSON.parse(decodeBody(result.body)) as AshbyBoardResponse;
    } catch {
      throw new JobSearchError("PROVIDER_MALFORMED_RESPONSE", "Ashby board response is not valid JSON", { context: { boardId: this.boardId } });
    }
    if (!Array.isArray(payload.data.jobs)) {
      throw new JobSearchError("PROVIDER_MALFORMED_RESPONSE", "Ashby board response missing jobs array", { context: { boardId: this.boardId } });
    }
    return payload;
  }
}

export function createAshbyProvider(options: AshbyProviderOptions): AshbyJobSearchProvider {
  return new AshbyJobSearchProvider(options);
}