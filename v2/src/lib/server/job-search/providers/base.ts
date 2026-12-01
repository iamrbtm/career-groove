/**
 * Base class for JobSearchProvider adapters (plan Section 4).
 *
 * Provides default implementations for health checks, circuit-breaker
 * management, and validation of request/response shapes. Adapters subclass
 * this and override the abstract methods. All method calls pass through
 * schema validation so a malformed provider response is caught before it
 * reaches the orchestrator.
 */

import { z } from "zod";
import type {
  JobSearchProvider,
  ProviderCapabilities,
  ProviderHealth,
  SearchRequest,
  SearchResultPage,
  PostingReference,
  RawJobPosting,
  VerificationResult,
  CostEstimate,
} from "../contracts/provider";
import type { ProviderId } from "../contracts/provider";
import {
  parseSearchRequest,
  parseSearchResultPage,
  parsePostingReference,
  parseRawJobPosting,
  parseVerificationResult,
  parseCostEstimate,
} from "../contracts/zod";
import {
  providerUnavailable,
  providerUnsupportedOperation,
  providerRateLimited,
  providerAuthFailed,
  validationFailed,
  internalError,
  isJobSearchError,
} from "../errors";
import type { Logger } from "../logger";
import { NoOpLogger } from "../logger";

export abstract class BaseJobSearchProvider implements JobSearchProvider {
  public abstract readonly id: ProviderId;
  public abstract readonly name: string;
  abstract capabilities(): ProviderCapabilities;

  protected logger: Logger;
  protected lastHealth: ProviderHealth | null = null;
  protected consecutiveFailures = 0;
  protected circuit: "closed" | "open" | "half-open" = "closed";
  protected circuitOpenUntil: number | null = null;

  constructor(logger: Logger = new NoOpLogger()) {
    this.logger = logger;
  }

  /** Adapter-specific health check. Default returns "healthy". */
  healthCheck(): Promise<ProviderHealth> {
    return Promise.resolve({
      providerId: this.id,
      status: "healthy",
      circuit: this.circuit,
      lastCheckedAt: new Date().toISOString(),
      consecutiveFailures: this.consecutiveFailures,
      lastError: null,
    });
  }

  /** Adapter-specific cost estimation. Default returns "free" and 0 cost. */
  estimateCost(_request: SearchRequest): Promise<CostEstimate> {
    return Promise.resolve({
      providerId: this.id,
      estimatedUsd: 0,
      free: true,
      basis: "default free",
    });
  }

  /**
   * Wrapper around subclass's raw search that validates the result page
   * shape before returning.
   */
  async search(request: SearchRequest): Promise<SearchResultPage> {
    parseSearchRequest(request); // validate input

    if (this.circuit === "open") {
      if (this.circuitOpenUntil && Date.now() < this.circuitOpenUntil) {
        throw providerUnavailable(this.id, request.correlationId);
      } else if (this.circuitOpenUntil && Date.now() >= this.circuitOpenUntil) {
        this.circuit = "half-open";
        this.circuitOpenUntil = null;
        this.logger.info(`circuit half-open for ${this.id}`);
      }
    }

    const start = Date.now();
    try {
      const result = await this.rawSearch(request);
      const validated = parseSearchResultPage(result);
      this.recordSuccess();
      this.logger.info(
        `search completed for ${this.id}`,
        {
          providerId: this.id,
          correlationId: request.correlationId,
          phase: "search",
          durationMs: Date.now() - start,
        }
      );
      return validated;
    } catch (error) {
      this.recordFailure(request.correlationId);
      throw this.wrapError(error, request.correlationId);
    }
  }

  /**
   * Wrapper around subclass's raw fetchPosting that validates the result.
   */
  async fetchPosting(reference: PostingReference): Promise<RawJobPosting> {
    parsePostingReference(reference);
    try {
      const raw = await this.rawFetchPosting(reference);
      return parseRawJobPosting(raw);
    } catch (error) {
      throw this.wrapError(error, reference.correlationId);
    }
  }

  /**
   * Wrapper around subclass's raw verifyPosting that validates the result.
   */
  async verifyPosting(reference: PostingReference): Promise<VerificationResult> {
    parsePostingReference(reference);
    try {
      const result = await this.rawVerifyPosting(reference);
      return parseVerificationResult(result);
    } catch (error) {
      throw this.wrapError(error, reference.correlationId);
    }
  }

  /**
   * Adapter-specific search implementation.
   * Must return a SearchResultPage-shaped object (it will be Zod-validated).
   */
  protected abstract rawSearch(request: SearchRequest): Promise<SearchResultPage>;

  /**
   * Adapter-specific fetchPosting implementation.
   */
  protected abstract rawFetchPosting(reference: PostingReference): Promise<RawJobPosting>;

  /**
   * Adapter-specific verifyPosting implementation.
   */
  protected abstract rawVerifyPosting(reference: PostingReference): Promise<VerificationResult>;

  /* ---------- Circuit-breaker helpers ---------- */

  protected recordSuccess(): void {
    this.consecutiveFailures = 0;
    this.circuit = "closed";
    this.circuitOpenUntil = null;
  }

  protected recordFailure(_correlationId: string | null): void {
    this.consecutiveFailures++;
    // Trip the breaker after 5 consecutive failures.
    if (this.consecutiveFailures >= 5) {
      this.circuit = "open";
      // Keep open for 60 seconds before half-open.
      this.circuitOpenUntil = Date.now() + 60_000;
      this.logger.warn(`circuit opened for ${this.id} after ${this.consecutiveFailures} consecutive failures`);
    }
  }

  /**
   * Wrap raw errors into typed JobSearchError subclasses.
   */
  protected wrapError(error: unknown, correlationId: string | null): Error {
    if (isJobSearchError(error)) return error;

    if (error instanceof z.ZodError) {
      return validationFailed(error.issues, correlationId);
    }

    if (error instanceof Error) {
      const msg = error.message.toLowerCase();
      if (msg.includes("rate limit") || msg.includes("429")) {
        return providerRateLimited(this.id, 60_000, correlationId);
      }
      if (msg.includes("auth") || msg.includes("unauthorized") || msg.includes("401")) {
        return providerAuthFailed(this.id, correlationId);
      }
      return providerUnavailable(this.id, correlationId, error);
    }

    return internalError(`Unexpected error in ${this.id}: ${String(error)}`, correlationId);
  }

  /* ---------- Optional helpers for subclasses ---------- */

  protected checkCapability(operation: string): void {
    const caps = this.capabilities();
    const mapping: Record<string, boolean> = {
      keywordSearch: caps.keywordSearch,
      pagination: caps.pagination,
      compensationAvailable: caps.compensationAvailable,
      directVerification: caps.directVerification,
      employerBoardEnumeration: caps.employerBoardEnumeration,
    };
    if (mapping[operation] === false) {
      throw providerUnsupportedOperation(this.id, operation, null);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Provider registry (Epic 9/15: health aggregation)                 */
/* ------------------------------------------------------------------ */

const providerRegistry: BaseJobSearchProvider[] = [];

export function registerJobSearchProvider(provider: BaseJobSearchProvider): void {
  if (!providerRegistry.includes(provider)) {
    providerRegistry.push(provider);
  }
}

export function getJobSearchProviders(): BaseJobSearchProvider[] {
  return [...providerRegistry];
}

export async function getJobSearchProviderHealth(): Promise<ProviderHealth[]> {
  const results: ProviderHealth[] = [];
  for (const provider of getJobSearchProviders()) {
    const health = await provider.healthCheck();
    results.push(health);
  }
  return results;
}

export function resetJobSearchProviderRegistry(): void {
  for (const provider of providerRegistry) {
    try {
      provider["lastHealth"] = null;
    } catch {
      // ignore
    }
  }
  providerRegistry.length = 0;
}