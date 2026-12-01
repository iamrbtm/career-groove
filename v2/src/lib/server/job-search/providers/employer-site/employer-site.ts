/**
 * Generic employer-site job discovery provider (Epic 7).
 *
 * Uses Brave Search with `site:` operator to search a single employer's
 * public career site.  This reuses the verified Brave API (Epic 6) so
 * that all SSRF protection, rate limiting, circuit breakers, and cost
 * accounting are shared across every provider in the pipeline.
 *
 * Each employer-site provider is configured with one employer's domain
 * from the LOCAL_EMPLOYER_REGISTRY.  The provider constructs queries of
 * the form `site:<domain> <query>` so that results are scoped to that
 * employer's career site only.
 *
 * This provider does not support fetchPosting (returns typed unsupported
 * operation) — discovery uses the sourceUrl directly.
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

export const EMPLOYER_SITE_BASE = "https://api.search.brave.com/res/v1/web/search";

export type EmployerSiteProviderOptions = {
  /** Brave Search API key via BRAVE_SEARCH_API_KEY env. */
  apiKey?: string;
  /** The employer domain to scope search to (e.g. "oregon.gov"). */
  domain: string;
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

export class EmployerSiteJobSearchProvider extends BaseJobSearchProvider implements JobSearchProvider {
  public readonly id: ProviderId = "employer-site";
  public readonly name = "Employer Site Search";

  private readonly http: ReturnType<typeof createHttpClient>;
  private readonly rateLimiter: ReturnType<typeof createRateLimiter>;
  private readonly domain: string;
  private readonly apiKey: string;
  private readonly country: string;
  private readonly searchLang: string;
  private readonly perPage: number;
  private readonly maxPages: number;
  private readonly safesearch: "off" | "moderate" | "strict";

  constructor(options: EmployerSiteProviderOptions) {
    super();
    this.apiKey = options.apiKey ?? process.env.BRAVE_SEARCH_API_KEY ?? "";
    this.domain = options.domain;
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
      const page = await this.fetchSearch(`site:${this.domain}`, 1, undefined);
      if (!Array.isArray(page.web?.results)) throw new JobSearchError("PROVIDER_MALFORMED_RESPONSE", `Employer-site response missing results for domain ${this.domain}`);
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
      const body = await this.fetchSearch(request.query, pageNum, undefined);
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
    throw new JobSearchError("PROVIDER_UNSUPPORTED_OPERATION", "Employer-site does not support fetchPosting; use the sourceUrl from search results", { isTerminal: false });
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
          evidence: "Employer-site verification: no source URL available",
          verifiedAt: new Date().toISOString(),
        };
      }
      const assertUrl = assertSafeUrl(url, true, reference.correlationId);
      const decision = this.rateLimiter.tryAcquire(new URL(url).hostname);
      if (!decision.allowed) {
        throw new JobSearchError("PROVIDER_RATE_LIMITED", "Employer-site verification rate limit hit", {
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
          evidence: `Employer-site verification: ${url} returned HTTP ${result.status}`,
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
        evidence: open ? `Employer-site verification: ${url} returned HTTP ${result.status}` : `Employer-site verification: ${url} appears closed`,
        verifiedAt: new Date().toISOString(),
      };
    } catch (error) {
      return {
        providerId: this.id,
        providerJobId: reference.providerJobId,
        isOpen: false,
        finalUrl: null,
        httpStatus: null,
        evidence: `Employer-site verification error: ${error instanceof Error ? error.message : String(error)}`,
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

  private async fetchSearch(query: string, page: number, freshness: string | undefined): Promise<{ type: string; query: { original: string; more_results_available?: boolean; altered?: string | null; cleaned?: string | null }; web?: { type: string; family_friendly?: boolean; results: { title: string; url: string; description?: string | null; age?: string | null }[] } }> {
    if (!this.apiKey) {
      throw new JobSearchError("PROVIDER_AUTH_FAILED", "Brave Search API key not configured — set BRAVE_SEARCH_API_KEY env var", {
        context: { providerId: this.id },
        isTerminal: true,
      });
    }

    const url = `${EMPLOYER_SITE_BASE}?${new URLSearchParams({
      q: `site:${this.domain} ${query}`,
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
      throw new JobSearchError("PROVIDER_RATE_LIMITED", "Employer-site rate limit hit", {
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
      throw new JobSearchError("PROVIDER_UNAVAILABLE", `Employer-site returned HTTP ${result.status}`, {
        context: { status: result.status },
        isRetryable: result.status >= 500 || result.status === 429,
      });
    }

    let payload: { type: string; query: { original: string; more_results_available?: boolean; altered?: string | null; cleaned?: string | null }; web?: { type: string; family_friendly?: boolean; results: { title: string; url: string; description?: string | null; age?: string | null }[] } };
    try {
      payload = JSON.parse(decodeBody(result.body)) as {
        type: string;
        query: { original: string; more_results_available?: boolean; altered?: string | null; cleaned?: string | null };
        web?: { type: string; family_friendly?: boolean; results: { title: string; url: string; description?: string | null; age?: string | null }[] };
      };
    } catch {
      throw new JobSearchError("PROVIDER_MALFORMED_RESPONSE", "Employer-site response is not valid JSON", {
        context: { providerId: this.id },
      });
    }

    if (payload.web?.type !== "search" || !Array.isArray(payload.web.results)) {
      throw new JobSearchError("PROVIDER_MALFORMED_RESPONSE", "Employer-site response missing web results", {
        context: { providerId: this.id },
      });
    }

    return payload;
  }

  private normalize(result: { title: string; url: string; description?: string | null; age?: string | null }): SearchResultEntry {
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

  private isPostingOpen(_body: string, _url: string): boolean {
    const lower = _body.toLowerCase();
    const closedSignals = ["position filled", "applications closed", "no longer available", "requisition inactive", "posting expired"];
    return !closedSignals.some((s) => lower.includes(s));
  }
}

export function createEmployerSiteProvider(options: EmployerSiteProviderOptions): EmployerSiteJobSearchProvider {
  return new EmployerSiteJobSearchProvider(options);
}
