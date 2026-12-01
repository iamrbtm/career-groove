/**
 * Lever ATS adapter (Epic 5).
 *
 * Uses Lever's public job board API:
 *   GET https://jobs.lever.co/api/v1/posted-jobs?leverSlug={boardSlug}
 *
 * Board postings expose structured fields and the public posting pages live
 * under: https://jobs.lever.co/{leverSlug}/{postingUuid}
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

export const LEVER_JOB_API_BASE = "https://jobs.lever.co/api/v1/posted-jobs";
export const LEVER_JOB_BASE = "https://jobs.lever.co";

export type LeverPosting = {
  _id: string;
  title: string;
  company: { name: string; url: string } | null;
  location: { name: string } | null;
  workplaceType: string;
  employmentType: string;
  salaryRange: { from: number; to: number; currency: string } | null;
  description: string;
  hostedAt: string;
  slug: string;
};

export type LeverBoardResponse = {
  data: {
    jobPostings: LeverPosting[];
  };
};

export type LeverProviderOptions = {
  /** Lever board slug (company slug). */
  boardSlug: string;
  perPage?: number;
  maxPages?: number;
  http?: ReturnType<typeof createHttpClient>;
  rateLimiter?: ReturnType<typeof createRateLimiter>;
};

export class LeverJobSearchProvider extends BaseJobSearchProvider implements JobSearchProvider {
  public readonly id: ProviderId = "lever";
  public readonly name = "Lever";

  private readonly http: ReturnType<typeof createHttpClient>;
  private readonly rateLimiter: ReturnType<typeof createRateLimiter>;
  private readonly boardSlug: string;
  private readonly maxPages: number;

  constructor(options: LeverProviderOptions) {
    super();
    this.boardSlug = options.boardSlug;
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
      keywordSearch: false,
      employerBoardEnumeration: true,
      directVerification: true,
      pagination: true,
      freshnessFilters: false,
      compensationAvailable: true,
    };
  }

  async healthCheck() {
    try {
      const _ = await this.fetchBoardPosts(1);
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
    const posts: LeverPosting[] = [];
    let page = 1;
    while (page <= this.maxPages) {
      const body = await this.fetchBoardPosts(page);
      posts.push(...body.data.jobPostings);
      if (body.data.jobPostings.length < 10 || page >= this.maxPages) break;
      page += 1;
    }
    const entries: SearchResultEntry[] = posts.map((post) => ({
      providerJobId: post._id,
      title: post.title,
      company: post.company?.name ?? "",
      location: post.location?.name ?? null,
      workMode: post.workplaceType === "fully_remote" ? "remote" : post.workplaceType === "hybrid" ? "hybrid" : post.workplaceType === "part_time" ? "part_time" : "onsite",
      salaryMin: post.salaryRange?.from ?? null,
      salaryMax: post.salaryRange?.to ?? null,
      salaryCurrency: post.salaryRange?.currency ?? "USD",
      sourceUrl: `${LEVER_JOB_BASE}/${this.boardSlug}/${post.slug}`,
      description: post.description,
      datePosted: post.hostedAt,
    }));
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
    const body = await this.fetchBoardPosts(1);
    const posting = body.data.jobPostings.find((p) => p._id === postingId);
    if (!posting) {
      throw new JobSearchError("CANDIDATE_NOT_FOUND", `Lever posting ${postingId} not found on board ${this.boardSlug}`, { correlationId: reference.correlationId });
    }
    return {
      providerId: this.id,
      providerJobId: postingId,
      title: posting.title,
      company: posting.company?.name ?? "",
      rawDescription: posting.description,
      structured: null,
      sourceUrl: `${LEVER_JOB_BASE}/${this.boardSlug}/${posting.slug}`,
      fetchedAt: new Date().toISOString(),
      deadline: null,
    };
  }

  async rawVerifyPosting(reference: PostingReference): Promise<VerificationResult> {
    const postingId = reference.providerJobId;
    const body = await this.fetchBoardPosts(1);
    const posting = body.data.jobPostings.find((p) => p._id === postingId);
    if (posting) {
      return {
        providerId: this.id,
        providerJobId: postingId,
        isOpen: true,
        finalUrl: `${LEVER_JOB_BASE}/${this.boardSlug}/${posting.slug}`,
        httpStatus: 200,
        evidence: `Lever board ${this.boardSlug} lists posting ${postingId}.`,
        verifiedAt: new Date().toISOString(),
      };
    }
    return {
      providerId: this.id,
      providerJobId: postingId,
      isOpen: false,
      finalUrl: null,
      httpStatus: 404,
      evidence: `Lever board ${this.boardSlug} no longer lists posting ${postingId}.`,
      verifiedAt: new Date().toISOString(),
    };
  }

  private async httpFetch(rawUrl: string, correlationId: string | null): Promise<FetchResult> {
    const url = assertSafeUrl(rawUrl, true, correlationId).toString();
    const decision = this.rateLimiter.tryAcquire("jobs.lever.co");
    if (!decision.allowed) {
      throw new JobSearchError("PROVIDER_RATE_LIMITED", "Lever rate limit hit", {
        correlationId,
        context: { retryAfterMs: decision.retryAfterMs },
      });
    }
    const result = await this.http.fetch(url, { correlationId, method: "GET" });
    if (result.status < 200 || result.status >= 300) {
      throw new JobSearchError("PROVIDER_UNAVAILABLE", `Lever fetch returned HTTP ${result.status}`, { correlationId });
    }
    return result;
  }

  private async fetchBoardPosts(page: number): Promise<LeverBoardResponse> {
    const url = `${LEVER_JOB_API_BASE}?page=${page}`;
    const result = await this.httpFetch(url, null);
    const payload = JSON.parse(decodeBody(result.body)) as LeverBoardResponse;
    if (!payload?.data?.jobPostings) {
      throw new JobSearchError("PROVIDER_MALFORMED_RESPONSE", "Lever board response missing jobPostings array", { context: { boardSlug: this.boardSlug } });
    }
    return payload;
  }
}

export function createLeverProvider(options: LeverProviderOptions): LeverJobSearchProvider {
  return new LeverJobSearchProvider(options);
}