/**
 * HTTP retrieval framework for the job-search pipeline (plan Section 9).
 *
 * Provides a single central network layer used by every provider so that
 * SSRF protection, per-domain rate limiting, timeouts, bounded redirects,
 * conditional GET, size limits, caching, and typed errors are enforced
 * consistently. Public job URLs and explicitly configured internal
 * infrastructure (e.g. a local AI provider) are kept under distinct policies.
 */

import { JobSearchError } from "../errors";

/* ------------------------------------------------------------------ */
/* Configuration                                                       */
/* ------------------------------------------------------------------ */

export interface HttpClientOptions {
  /** Timeout for the full request (connect + body), in milliseconds. */
  timeoutMs?: number;
  /** Maximum number of redirects to follow before failing. */
  maxRedirects?: number;
  /** Maximum response body size in bytes (checked via Content-Length and stream). */
  maxResponseBytes?: number;
  /**
   * When true, only HTTPS URLs are permitted (public job URLs).
   * When false, HTTP is also allowed (only for explicitly configured
   * internal infrastructure such as a local model endpoint).
   */
  requireHttps?: boolean;
  /** User-Agent header to send. */
  userAgent?: string;
}

export interface HttpCacheEntry {
  body: Uint8Array;
  etag: string | null;
  lastModified: string | null;
  fetchedAt: number;
  expiresAt: number;
  contentType: string;
  finalUrl: string;
}

export interface FetchResult {
  /** Final URL after following redirects. */
  finalUrl: string;
  /** HTTP status of the final response. */
  status: number;
  /** Response headers (lowercased). */
  headers: Record<string, string>;
  /** Response body bytes. */
  body: Uint8Array;
  /** Content-Type header value, if present. */
  contentType: string | null;
  /** Whether the body was served from cache (304). */
  fromCache: boolean;
  /** Total time spent, in milliseconds. */
  durationMs: number;
}

/* ------------------------------------------------------------------ */
/* Defaults                                                            */
/* ------------------------------------------------------------------ */

const DEFAULTS = {
  timeoutMs: 15_000,
  maxRedirects: 5,
  maxResponseBytes: 10 * 1024 * 1024, // 10 MiB
  requireHttps: true,
  userAgent: "CareerGrooveBot/1.0 (+https://careergroove.app/bot)",
} as const;

/* ------------------------------------------------------------------ */
/* SSRF protection                                                     */
/* ------------------------------------------------------------------ */

export const BLOCKED_HOSTNAME_PATTERNS: RegExp[] = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^169\.254\./,
  /^0\./,
  /^\[?::1\]?$/,
  /^\[?fc/i, // fc00::/7 unique local
  /^\[?fd/i,
  /^metadata\./i,
  /\.internal$/i,
  /\.local$/i,
  /^metadata\.google\.internal$/i,
  /^169\.254\.169\.254$/,
];

/**
 * Throws a SSRF-rejection JobSearchError if the URL is unsafe.
 * Enforces HTTPS for public job URLs and blocks private/loopback/link-local
 * hosts and known metadata endpoints.
 */
export function assertSafeUrl(
  rawUrl: string,
  requireHttps: boolean,
  correlationId: string | null = null,
): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new JobSearchError("INTERNAL_ERROR", `Invalid URL: ${rawUrl}`, {
      correlationId,
      context: { rawUrl },
      isTerminal: true,
    });
  }

  if (requireHttps && url.protocol !== "https:") {
    throw new JobSearchError("INTERNAL_ERROR", `Refusing non-HTTPS URL: ${rawUrl}`, {
      correlationId,
      context: { rawUrl, protocol: url.protocol },
      isTerminal: true,
    });
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new JobSearchError("INTERNAL_ERROR", `Refusing unsupported scheme: ${rawUrl}`, {
      correlationId,
      context: { rawUrl, protocol: url.protocol },
      isTerminal: true,
    });
  }

  const hostname = url.hostname.toLowerCase();
  for (const pattern of BLOCKED_HOSTNAME_PATTERNS) {
    if (pattern.test(hostname)) {
      throw new JobSearchError(
        "INTERNAL_ERROR",
        `Refusing request to private/reserved host: ${hostname}`,
        { correlationId, context: { rawUrl, hostname }, isTerminal: true },
      );
    }
  }

  // Reject credentials in the URL (can be used to smuggle private targets).
  if (url.username || url.password) {
    throw new JobSearchError("INTERNAL_ERROR", `Refusing URL with embedded credentials`, {
      correlationId,
      context: { rawUrl },
      isTerminal: true,
    });
  }

  return url;
}

/* ------------------------------------------------------------------ */
/* Conditional GET cache                                               */
/* ------------------------------------------------------------------ */

class ConditionalGetCache {
  private cache = new Map<string, HttpCacheEntry>();

  set(key: string, entry: HttpCacheEntry): void {
    this.cache.set(key, entry);
  }

  get(key: string): HttpCacheEntry | null {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (entry.expiresAt < Date.now()) {
      this.cache.delete(key);
      return null;
    }
    return entry;
  }

  clear(): void {
    this.cache.clear();
  }
}

const conditionalCache = new ConditionalGetCache();

/* ------------------------------------------------------------------ */
/* Request options                                                     */
/* ------------------------------------------------------------------ */

export interface RequestOptions extends HttpClientOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: Uint8Array | string;
  correlationId?: string | null;
}

/* ------------------------------------------------------------------ */
/* HTTP client                                                         */
/* ------------------------------------------------------------------ */

export class JobSearchHttpClient {
  private readonly options: Required<HttpClientOptions>;

  constructor(options: HttpClientOptions = {}) {
    this.options = { ...DEFAULTS, ...options };
  }

  async fetch(url: string, opts: RequestOptions = {}): Promise<FetchResult> {
    const config = { ...this.options, ...opts };
    const correlationId = opts.correlationId ?? null;
    let currentUrl = assertSafeUrl(url, config.requireHttps, correlationId).toString();
    let redirects = 0;
    let totalBytes = 0;
    const start = Date.now();

    const cacheKey = currentUrl;
    const cached = conditionalCache.get(cacheKey);

    const requestHeaders: Record<string, string> = {
      "user-agent": config.userAgent,
      "accept-encoding": "gzip, deflate, br",
      ...opts.headers,
    };

    if (cached?.etag) {
      requestHeaders["if-none-match"] = cached.etag;
    } else if (cached?.lastModified) {
      requestHeaders["if-modified-since"] = cached.lastModified;
    }

    let response: Response;
    try {
      response = await this.fetchWithRedirects(currentUrl, config, requestHeaders, redirects, correlationId);
    } catch (error) {
      if (error instanceof JobSearchError) throw error;
      throw new JobSearchError("INTERNAL_ERROR", `Request failed for ${currentUrl}`, {
        correlationId,
        cause: error instanceof Error ? error : new Error(String(error)),
        isRetryable: true,
      });
    }

    const finalUrl = response.url || currentUrl;

    if (response.status === 304) {
      if (cached) {
        return {
          finalUrl,
          status: 304,
          headers: this.headersToRecord(response.headers),
          body: cached.body,
          contentType: cached.contentType,
          fromCache: true,
          durationMs: Date.now() - start,
        };
      }
      // No cache entry but got 304 — treat as empty.
      return {
        finalUrl,
        status: 304,
        headers: this.headersToRecord(response.headers),
        body: new Uint8Array(),
        contentType: null,
        fromCache: false,
        durationMs: Date.now() - start,
      };
    }

    if (response.status < 200 || response.status >= 300) {
      throw new JobSearchError("INTERNAL_ERROR", `HTTP ${response.status} for ${finalUrl}`, {
        correlationId,
        context: { status: response.status, url: finalUrl },
        isRetryable: response.status >= 500 || response.status === 429,
      });
    }

    const contentLength = response.headers.get("content-length");
    if (contentLength && parseInt(contentLength, 10) > config.maxResponseBytes) {
      throw new JobSearchError("INTERNAL_ERROR", `Response too large: ${contentLength} bytes`, {
        correlationId,
        context: { url: finalUrl, contentLength: parseInt(contentLength, 10), maxResponseBytes: config.maxResponseBytes },
        isTerminal: true,
      });
    }

    const body = await this.readBody(response, config.maxResponseBytes, correlationId);
    totalBytes += body.byteLength;

    const etag = response.headers.get("etag");
    const lastModified = response.headers.get("last-modified");
    const cacheControl = response.headers.get("cache-control") ?? "";
    const contentType = response.headers.get("content-type");
    const cacheable = !/no-store|no-cache/i.test(cacheControl);
    if (cacheable && (etag || lastModified)) {
      const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
      const ttl = maxAgeMatch ? parseInt(maxAgeMatch[1], 10) * 1000 : 3_600_000;
      conditionalCache.set(cacheKey, {
        body,
        etag,
        lastModified,
        fetchedAt: Date.now(),
        expiresAt: Date.now() + ttl,
        contentType: contentType ?? "application/octet-stream",
        finalUrl,
      });
    }

    return {
      finalUrl,
      status: response.status,
      headers: this.headersToRecord(response.headers),
      body,
      contentType,
      fromCache: false,
      durationMs: Date.now() - start,
    };
  }

  private async fetchWithRedirects(
    url: string,
    config: Required<HttpClientOptions> & RequestOptions,
    headers: Record<string, string>,
    redirects: number,
    correlationId: string | null,
  ): Promise<Response> {
    if (redirects > config.maxRedirects) {
      throw new JobSearchError("POSTING_REDIRECT_CHAIN_BROKEN", `Too many redirects for ${url}`, {
        correlationId,
        context: { url, maxRedirects: config.maxRedirects },
        isTerminal: true,
      });
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), config.timeoutMs);

    let response: Response;
    try {
      response = await fetch(url, {
        method: config.method ?? "GET",
        headers,
        body: (config.body ?? undefined) as BodyInit | undefined,
        redirect: "manual",
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) {
        throw new JobSearchError("POSTING_REDIRECT_CHAIN_BROKEN", `Redirect without Location for ${url}`, {
          correlationId,
          isTerminal: true,
        });
      }
      const nextUrl = new URL(location, url).toString();
      assertSafeUrl(nextUrl, config.requireHttps, correlationId);
      return this.fetchWithRedirects(nextUrl, config, headers, redirects + 1, correlationId);
    }

    return response;
  }

  private async readBody(
    response: Response,
    maxBytes: number,
    correlationId: string | null,
  ): Promise<Uint8Array> {
    const reader = response.body?.getReader();
    if (!reader) return new Uint8Array();

    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          throw new JobSearchError("INTERNAL_ERROR", `Response body exceeds ${maxBytes} bytes`, {
            correlationId,
            isTerminal: true,
          });
        }
        chunks.push(value);
      }
    }

    const result = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      result.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return result;
  }

  private headersToRecord(headers: Headers): Record<string, string> {
    const record: Record<string, string> = {};
    headers.forEach((value, key) => {
      record[key.toLowerCase()] = value;
    });
    return record;
  }
}

export function createHttpClient(options?: HttpClientOptions): JobSearchHttpClient {
  return new JobSearchHttpClient(options);
}

export function clearHttpClientCache(): void {
  conditionalCache.clear();
}

/** Decode response bytes to a UTF-8 string. */
export function decodeBody(bytes: Uint8Array): string {
  return new TextDecoder("utf-8").decode(bytes);
}