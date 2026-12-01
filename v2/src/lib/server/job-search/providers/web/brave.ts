/**
 * Brave Search API web discovery provider (Epic 6).
 *
 * Uses Brave Search's public web search API:
 *   GET https://api.search.brave.com/res/v1/web/search
 *
 * Requires BRAVE_SEARCH_API_KEY in environment/config (never hardcoded).
 * Supports keyword search, pagination, freshness filters, and per-domain
 * rate limiting via the shared HTTP client (SSRF protection included).
 * No fallback to other search engines — results come from Brave's own index.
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

export const BRAVE_WEB_SEARCH_BASE = "https://api.search.brave.com/res/v1/web/search";
export const BRAVE_API_ENV = "BRAVE_SEARCH_API_KEY";

export type BraveSearchResult = {
  title: string;
  url: string;
  description?: string | null;
  age?: string | null;
  language?: string | null;
};

export type BraveSearchResponse = {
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
    results: BraveSearchResult[];
  };
};

export type BraveProviderOptions = {
  /** Brave Search API key (recommended via BRAVE_SEARCH_API_KEY env). */
  apiKey?: string;
  /** Default country code (default "US"). */
  country?: string;
  /** Default language code (default "en"). */
  searchLang?: string;
  /** Maximum results per page (max 20, default 20). */
  perPage?: number;
  /** Maximum pages to enumerate (default 5). */
  maxPages?: number;
  /** SafeSearch level: off, moderate, strict (default "moderate"). */
  safesearch?: "off" | "moderate" | "strict";
  http?: ReturnType<typeof createHttpClient>;
  rateLimiter?: ReturnType<typeof createRateLimiter>;
};

export class BraveJobSearchProvider extends BaseJobSearchProvider implements JobSearchProvider {
  public readonly id: ProviderId = "brave";
  public readonly name = "Brave Search";

  private readonly http: ReturnType<typeof createHttpClient>;
  private readonly rateLimiter: ReturnType<typeof createRateLimiter>;
  private readonly apiKey: string;
  private readonly country: string;
  private readonly searchLang: string;
  private readonly perPage: number;
  private readonly maxPages: number;
  private readonly safesearch: "off" | "moderate" | "strict";

  constructor(options: BraveProviderOptions) {
    super();
    this.apiKey = options.apiKey ?? process.env[BRAVE_API_ENV] ?? "";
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
      employerBoardEnumeration: false,
      directVerification: true,
      pagination: true,
      freshnessFilters: true,
      compensationAvailable: false,
    };
  }

  async healthCheck() {
    try {
      const page = await this.fetchWebSearch("CareerGroove health check", 1, undefined);
      if (!Array.isArray(page.web?.results)) throw new JobSearchError("PROVIDER_MALFORMED_RESPONSE", "Brave web response missing results array");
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
    const freshness = this.freshnessParam(request.freshnessDays);

    while (pageNum <= this.maxPages) {
      const body = await this.fetchWebSearch(request.query, pageNum, freshness);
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
    throw new JobSearchError("PROVIDER_UNSUPPORTED_OPERATION", "Brave Search does not support fetchPosting directly; use the official posting URL from sourceUrl", { isTerminal: false });
  }

  async rawVerifyPosting(reference: PostingReference): Promise<VerificationResult> {
    try {
      const hostname = new URL(reference.sourceUrl).hostname;
      const assertUrl = assertSafeUrl(reference.sourceUrl, true, reference.correlationId);
      const decision = this.rateLimiter.tryAcquire(hostname);
      if (!decision.allowed) {
        throw new JobSearchError("PROVIDER_RATE_LIMITED", "Brave verification rate limit hit", {
          correlationId: reference.correlationId,
          context: { retryAfterMs: decision.retryAfterMs },
        });
      }
      const result = await this.http.fetch(reference.sourceUrl, { correlationId: reference.correlationId, method: "GET" });
      if (result.status < 200 || result.status >= 300) {
        return {
          providerId: this.id,
          providerJobId: reference.providerJobId,
          isOpen: false,
          finalUrl: null,
          httpStatus: result.status,
          evidence: `Brave verification: ${reference.sourceUrl} returned HTTP ${result.status}`,
          verifiedAt: new Date().toISOString(),
        };
      }
      const body = decodeBody(result.body);
      const open = this.isPostingOpen(body, reference.sourceUrl);
      return {
        providerId: this.id,
        providerJobId: reference.providerJobId,
        isOpen: open,
        finalUrl: result.finalUrl,
        httpStatus: result.status,
        evidence: open ? `Brave verification: ${reference.sourceUrl} returned HTTP ${result.status}` : `Brave verification: ${reference.sourceUrl} appears closed`,
        verifiedAt: new Date().toISOString(),
      };
    } catch (error) {
      return {
        providerId: this.id,
        providerJobId: reference.providerJobId,
        isOpen: false,
        finalUrl: null,
        httpStatus: null,
        evidence: `Brave verification error: ${error instanceof Error ? error.message : String(error)}`,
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

  /* ---------- Internals ---------- */

  private async fetchWebSearch(query: string, page: number, freshness: string | undefined): Promise<BraveSearchResponse> {
    if (!this.apiKey) {
      throw new JobSearchError("PROVIDER_AUTH_FAILED", "Brave Search API key not configured — set BRAVE_SEARCH_API_KEY env var", {
        context: { providerId: this.id },
        isTerminal: true,
      });
    }

    const offset = (page - 1) * this.perPage;
    const url = `${BRAVE_WEB_SEARCH_BASE}?${new URLSearchParams({
      q: query,
      country: this.country,
      search_lang: this.searchLang,
      count: String(this.perPage),
      offset: String(offset),
      safesearch: this.safesearch,
      ...(freshness ? { freshness } : {}),
    })}`;

    const assertUrl = assertSafeUrl(url, true, null);
    const domain = new URL(assertUrl.href).hostname;
    const decision = this.rateLimiter.tryAcquire(domain);
    if (!decision.allowed) {
      throw new JobSearchError("PROVIDER_RATE_LIMITED", "Brave rate limit hit", {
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
      throw new JobSearchError("PROVIDER_UNAVAILABLE", `Brave Search returned HTTP ${result.status}`, {
        context: { status: result.status },
        isRetryable: result.status >= 500 || result.status === 429,
      });
    }

    let payload: BraveSearchResponse;
    try {
      payload = JSON.parse(decodeBody(result.body)) as BraveSearchResponse;
    } catch {
      throw new JobSearchError("PROVIDER_MALFORMED_RESPONSE", "Brave Search response is not valid JSON", {
        context: { providerId: this.id },
      });
    }

    if (payload.web?.type !== "search" || !Array.isArray(payload.web.results)) {
      throw new JobSearchError("PROVIDER_MALFORMED_RESPONSE", "Brave Search response missing web results", {
        context: { providerId: this.id },
      });
    }

    return payload;
  }

  private normalize(result: BraveSearchResult): SearchResultEntry {
    return {
      providerJobId: result.url,
      title: result.title,
      company: "",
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

  private freshnessParam(freshnessDays: number | null): string | undefined {
    if (!freshnessDays || freshnessDays <= 0) return undefined;
    if (freshnessDays <= 1) return "pd";
    if (freshnessDays <= 7) return "pw";
    if (freshnessDays <= 31) return "pm";
    return "py";
  }

  private isPostingOpen(_body: string, _url: string): boolean {
    const lower = _body.toLowerCase();
    const closedSignals = ["position filled", "applications closed", "no longer available", "requisition inactive", "posting expired"];
    return !closedSignals.some((s) => lower.includes(s));
  }
}

export function createBraveProvider(options: BraveProviderOptions): BraveJobSearchProvider {
  return new BraveJobSearchProvider(options);
}
