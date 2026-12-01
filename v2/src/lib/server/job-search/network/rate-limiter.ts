/**
 * Per-domain token-bucket rate limiter for job-search HTTP traffic.
 */

export interface TokenBucketRateLimitOptions {
  /** Max requests per window. */
  maxRequests: number;
  /** Window length in milliseconds. */
  windowMs: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  retryAfterMs: number;
}

export class TokenBucketRateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly buckets = new Map<string, { tokens: number; lastRefill: number }>();

  constructor(options: TokenBucketRateLimitOptions) {
    this.maxRequests = options.maxRequests;
    this.windowMs = options.windowMs;
  }

  /**
   * Attempts to consume one token for the given domain.
   * Returns an allowed decision; when denied, retryAfterMs is when a token frees up.
   */
  tryAcquire(domain: string, now: number = Date.now()): RateLimitDecision {
    const existing = this.buckets.get(domain);
    if (!existing || now - existing.lastRefill >= this.windowMs) {
      this.buckets.set(domain, { tokens: this.maxRequests, lastRefill: now });
    }
    const bucket = this.buckets.get(domain)!;
    if (bucket.tokens >= 1) {
      bucket.tokens -= 1;
      return { allowed: true, retryAfterMs: 0 };
    }
    const elapsed = now - bucket.lastRefill;
    const sinceLastToken = this.maxRequests * this.windowMs - (this.maxRequests - bucket.tokens) * this.windowMs;
    const waitMs = Math.max(0, this.windowMs - (elapsed % this.windowMs)) + (this.maxRequests - bucket.tokens) * this.windowMs;
    return { allowed: false, retryAfterMs: Math.max(0, waitMs - (elapsed % this.windowMs)) };
  }

  /** Returns current tokens remaining for a domain (for observability). */
  tokensRemaining(domain: string, now: number = Date.now()): number {
    const existing = this.buckets.get(domain);
    if (!existing) return this.maxRequests;
    const elapsed = now - existing.lastRefill;
    const tokens = Math.min(this.maxRequests, existing.tokens + Math.floor((elapsed / this.windowMs) * this.maxRequests));
    this.buckets.set(domain, { tokens, lastRefill: now - (tokens >= this.maxRequests ? this.windowMs : 0) });
    return tokens;
  }
}

export function createRateLimiter(options: TokenBucketRateLimitOptions): TokenBucketRateLimiter {
  return new TokenBucketRateLimiter(options);
}
