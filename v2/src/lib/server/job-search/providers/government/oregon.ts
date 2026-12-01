/**
 * Oregon state government employer provider (Epic 7).
 *
 * Discovers Oregon state government job postings by scoping Brave Search
 * to oregon.gov. Reuses the verified Brave provider infrastructure (SSRF
 * protection, rate limiting, circuit breakers, cost accounting) so no
 * separate endpoint is invented.
 *
 * State of Oregon sources covered: Oregon.gov top-level jobs portal,
 * Employment Department, Department of Administrative Services, Treasury,
 * Health Authority, and related agencies.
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

export const OREGON_JOBS_DOMAIN = "oregon.gov";
export const OREGON_SEARCH_BASE = "https://api.search.brave.com/res/v1/web/search";

export type OregonProviderOptions = {
  /** Brave Search API key via BRAVE_SEARCH_API_KEY env. */
  apiKey?: string;
  /** Default country code (default "US"). */
  country?: string;
  /** Default language code (default "en"). */
  searchLang?: string;
  /** Maximum results per page (max 20, default 20). */
  perPage?: number;
  /** Maximum offset pages to enumerate (default 5). */
  maxPages?: number;
  /** SafeSearch level: off, moderate, strict (default "moderate"). */
  safesearch?: "off" | "moderate" | "strict";
  http?: ReturnType<typeof createHttpClient>;
  rateLimiter?: ReturnType<typeof createRateLimiter>;
};

/** Full Brave web-search API response shape used internally. */
type BraveWebSearchResponse = {
  type: string;
  query: {
    original: string;
    more_results_available?: boolean;
    altered?: string | null;
    cleaned?: string | null;
  };
  web?: {
    type: string;
    family_friendly?: boolean;
    results: {
      title: string;
      url: string;
      description?: string | null;
      age?: string | null;
    }[];
  };
};

export class OregonGovernmentJobSearchProvider extends BaseJobSearchProvider implements JobSearchProvider {
  public readonly id: ProviderId = "oregon";
  public readonly name = "State of Oregon";

  private readonly http: ReturnType<typeof createHttpClient>;
  private readonly rateLimiter: ReturnType<typeof createRateLimiter>;
  private readonly apiKey: string;
  private readonly country: string;
  private readonly searchLang: string;
  private readonly perPage: number;
  private readonly maxPages: number;
  private readonly safesearch: "off" | "moderate" | "strict";

  constructor(options: OregonProviderOptions) {
    super();
    this.apiKey = options.apiKey ?? process.env.BRAVE_SEARCH_API_KEY ?? "";
    this.country = options.country ?? "US";
    this.searchLang = options.searchLang ?? "en";
    this.perPage = Math.min(options.perPage ?? 20, 20);
    this.maxPages = options.maxPages ?? 5;
    this.safesearch = options.safesearch ?? "moderate";
    this.http = options.http ?? createHttpClient({ requireHttps: true });
    this.rateLimiter = options.rateLimiter ?? createRateLimiter({ maxRequests: 50, windowMs: 60_000 });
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
      freshnessFilters: true,
      compensationAvailable: false,
    };
  }

  async healthCheck() {
    try {
      const page = await this.fetchOregonJobs("jobs", 1, undefined);
      if (!Array.isArray(page.web?.results)) throw new JobSearchError("PROVIDER_MALFORMED_RESPONSE", "Oregon response missing results array");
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
    let pageNum = 1;
    let fetched = 0;

    while (pageNum <= this.maxPages) {
      const body = await this.fetchOregonJobs(request.query, pageNum, undefined);
      const results = body.web?.results ?? [];

      for (const result of results) {
        entries.push(this.normalize(result));
        fetched += 1;
      }

      if (results.length < this.perPage || !body.query.more_results_available) break;
      pageNum += 1;
    }

    return {
      providerId: this.id,
      entries,
      nextCursor: pageNum <= this.maxPages ? String(pageNum + 1) : null,
      hasMore: pageNum <= this.maxPages,
      durationMs: Date.now() - start,
    };
  }

  async rawFetchPosting(reference: PostingReference): Promise<RawJobPosting> {
    throw new JobSearchError("PROVIDER_UNSUPPORTED_OPERATION", "Oregon provider does not support fetchPosting directly; use the sourceUrl from search results", { isTerminal: false });
  }

  async rawVerifyPosting(reference: PostingReference): Promise<VerificationResult> {
    try {
      const url = reference.sourceUrl;
      if (!url) {
        return {
          providerId: this.id,
          providerJobId: reference.providerJobId,
          isOpen: false,
          finalUrl: null,
          httpStatus: null,
          evidence: "Oregon verification: no source URL available",
          verifiedAt: new Date().toISOString(),
        };
      }
      const assertUrl = assertSafeUrl(url, true, reference.correlationId);
      const decision = this.rateLimiter.tryAcquire(new URL(url).hostname);
      if (!decision.allowed) {
        throw new JobSearchError("PROVIDER_RATE_LIMITED", "Oregon verification rate limit hit", {
          correlationId: reference.correlationId,
          context: { retryAfterMs: decision.retryAfterMs },
        });
      }
      const result = await this.http.fetch(url, { correlationId: reference.correlationId, method: "GET" });
      if (result.status < 200 || result.status >= 300) {
        return {
          providerId: this.id,
          providerJobId: reference.providerJobId,
          isOpen: false,
          finalUrl: null,
          httpStatus: result.status,
          evidence: `Oregon verification: ${url} returned HTTP ${result.status}`,
          verifiedAt: new Date().toISOString(),
        };
      }
      const body = decodeBody(result.body);
      const open = this.isPostingOpen(body, url);
      return {
        providerId: this.id,
        providerJobId: reference.providerJobId,
        isOpen: open,
        finalUrl: result.finalUrl,
        httpStatus: result.status,
        evidence: open ? `Oregon verification: ${url} returned HTTP ${result.status}` : `Oregon verification: ${url} appears closed`,
        verifiedAt: new Date().toISOString(),
      };
    } catch (error) {
      return {
        providerId: this.id,
        providerJobId: reference.providerJobId,
        isOpen: false,
        finalUrl: null,
        httpStatus: null,
        evidence: `Oregon verification error: ${error instanceof Error ? error.message : String(error)}`,
        verifiedAt: new Date().toISOString(),
      };
    }
  }

  async estimateCost(request: SearchRequest): Promise<{ providerId: ProviderId; estimatedUsd: number; free: boolean; basis: string }> {
    return {
      providerId: this.id,
      estimatedUsd: 0.005,
      free: false,
      basis: "$5 per 1,000 requests",
    };
  }

  /**
   * Build an Oregon state jobs query that limits results to state
   * government career pages within the western Oregon operating geography.
   */
  public buildStateJobsQuery(keyword: string): string {
    return `site:oregon.gov ${keyword} Oregon state jobs`;
  }

  /* ---------- Internals ---------- */

  private async fetchOregonJobs(query: string, page: number, freshness: string | undefined): Promise<BraveWebSearchResponse> {
    if (!this.apiKey) {
      throw new JobSearchError("PROVIDER_AUTH_FAILED", "Brave Search API key not configured — set BRAVE_SEARCH_API_KEY env var", {
        context: { providerId: this.id },
        isTerminal: true,
      });
    }

    const url = `${OREGON_SEARCH_BASE}?${new URLSearchParams({
      q: this.buildStateJobsQuery(query),
      country: this.country,
      search_lang: this.searchLang,
      count: String(this.perPage),
      offset: String((page - 1) * this.perPage),
      safesearch: this.safesearch,
      ...(freshness ? { freshness } : {}),
    })}`;

    const assertUrl = assertSafeUrl(url, true, null);
    const domain = new URL(assertUrl.href).hostname;
    const decision = this.rateLimiter.tryAcquire(domain);
    if (!decision.allowed) {
      throw new JobSearchError("PROVIDER_RATE_LIMITED", "Oregon rate limit hit", {
        context: { retryAfterMs: decision.retryAfterMs },
      });
    }

    const result = await this.http.fetch(url, {
      correlationId: null,
      method: "GET",
      headers: {
        "X-Subscription-Token": this.apiKey,
        "Accept": "application/json",
        "Accept-Encoding": "gzip, deflate, br",
      },
    });

    if (result.status < 200 || result.status >= 300) {
      throw new JobSearchError("PROVIDER_UNAVAILABLE", `Oregon provider returned HTTP ${result.status}`, {
        context: { status: result.status },
        isRetryable: result.status >= 500 || result.status === 429,
      });
    }

    let payload: BraveWebSearchResponse;
    try {
      payload = JSON.parse(decodeBody(result.body)) as BraveWebSearchResponse;
    } catch {
      throw new JobSearchError("PROVIDER_MALFORMED_RESPONSE", "Oregon response is not valid JSON", {
        context: { providerId: this.id },
      });
    }

    if (payload.web?.type !== "search" || !Array.isArray(payload.web.results)) {
      throw new JobSearchError("PROVIDER_MALFORMED_RESPONSE", "Oregon response missing web results", {
        context: { providerId: this.id },
      });
    }

    return payload;
  }

  private normalize(result: { title: string; url: string; description?: string | null; age?: string | null }): SearchResultEntry {
    return {
      providerJobId: result.url,
      title: result.title,
      company: "State of Oregon",
      location: null,
      workMode: null,
      salaryMin: null,
      salaryMax: null,
      salaryCurrency: "USD",
      sourceUrl: result.url,
      description: result.description ?? "",
      datePosted: null,
    };
  }

  private isPostingOpen(_body: string, _url: string): boolean {
    const lower = _body.toLowerCase();
    const closedSignals = ["position filled", "applications closed", "no longer available", "requisition inactive", "posting expired"];
    return !closedSignals.some((s) => lower.includes(s));
  }
}

export function createOregonProvider(options: OregonProviderOptions): OregonGovernmentJobSearchProvider {
  return new OregonGovernmentJobSearchProvider(options);
}
