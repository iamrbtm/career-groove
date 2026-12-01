/**
 * Board type detection from employer career site URLs (Epic 9).
 *
 * Detects which ATS platform an employer uses by analyzing career page
 * URLs and page content. Known types: greenhouse, lever, ashby, custom.
 * Detection is based on URL path patterns and HTML signatures.
 *
 * All detection is read-only and safe — no network fetches beyond what
 * the caller explicitly provides. Board detection supports the state
 * machine integration (Epic 10+) and employer intelligence scoring
 * (Epic 12+).
 */

import { assertSafeUrl, decodeBody } from "../network/http-client";
import type { createHttpClient } from "../network/http-client";
import type { createRateLimiter } from "../network/rate-limiter";

export type BoardType = "greenhouse" | "lever" | "ashby" | "custom";

export type BoardDetection = {
  boardType: BoardType;
  boardId: string;
  /** The canonical career page path pattern (e.g. "/jobs"). */
  pathPattern: string;
  /** The employer's canonical domain. */
  domain: string;
  /** Matched URL the detector analyzed. */
  matchedUrl: string;
  /** Confidence 0–100 of this detection. */
  confidence: number;
  /** Optional evidence HTML snippet if available. */
  evidence?: string;
};

/**
 * Detect board type from a careers page URL and optional HTML body.
 *
 * Detection rules follow ordered priority: URL path patterns first,
 * then HTML meta/signature patterns. A "custom" type is returned if
 * no known pattern matches, so the caller can decide whether to
 * attempt enrollment or skip.
 *
 * @param url The careers page URL to detect from.
 * @param body Optional HTML body content (if already fetched). If omitted,
 *   detection relies solely on URL patterns, which may yield "custom".
 */
export function detectBoardTypeFromUrl(url: string, body?: string): BoardDetection {
  const lowerUrl = url.toLowerCase();
  const lowerBody = body ? body.toLowerCase() : "";

  // 1. Greenhouse: /jobs or /careers with greenhouse signatures
  if (/.*jobs\??/.test(url) || /.*careers\?*/.test(url)) {
    // Greenhouse-specific HTML markers
    if (/<meta[^>]*name=["']GH["']/.test(body ?? "") ||
        /gh-sprite|Greenhouse/.test(body ?? "")) {
      return {
        boardType: "greenhouse",
        boardId: extractGreenhouseBoardId(url),
        pathPattern: "/jobs",
        domain: new URL(url).hostname,
        matchedUrl: url,
        confidence: 95,
      };
    }
  }

  // 2. Lever: /jobs or /jobs/ with lever signatures
  if (/.*jobs\?.*/.test(url) || /\/jobs\//.test(url)) {
    if (/data-company-name|lever| Lever /.test(body ?? "")) {
      return {
        boardType: "lever",
        boardId: extractLeverBoardId(url),
        pathPattern: "/jobs",
        domain: new URL(url).hostname,
        matchedUrl: url,
        confidence: 90,
      };
    }
  }

  // 3. Ashby: /jobs or careers with ashby signatures
  if (/.*jobs\?.*/.test(url) || /.*careers\?*/.test(url)) {
    if (/data-ashby-embed|Ashby|ashby\.io/.test(body ?? "")) {
      return {
        boardType: "ashby",
        boardId: extractAshbyBoardId(url),
        pathPattern: "/jobs",
        domain: new URL(url).hostname,
        matchedUrl: url,
        confidence: 90,
      };
    }
  }

  // 4. Custom: fallback
  return {
    boardType: "custom",
    boardId: generateBoardId(url),
    pathPattern: "/jobs",
    domain: new URL(url).hostname,
    matchedUrl: url,
    confidence: 30,
  };
}

/** Extract a best-effort board ID from a Greenhouse URL. */
function extractGreenhouseBoardId(url: string): string {
  const match = url.match(/\/jobs\?board=([^&]+)/i);
  return match ? match[1] : generateBoardId(url);
}

/** Extract a best-effort board ID from a Lever URL. */
function extractLeverBoardId(url: string): string {
  const match = url.match(/\/jobs\/([^\/]+)/i);
  return match ? match[1] : generateBoardId(url);
}

/** Extract a best-effort board ID from an Ashby URL. */
function extractAshbyBoardId(url: string): string {
  const match = url.match(/\/jobs\/([^\/]+)/i);
  return match ? match[1] : generateBoardId(url);
}

function generateBoardId(url: string): string {
  const hash = url.split("/").slice(-2).join("-");
  return hash.replace(/[^a-z0-9-]/gi, "").toLowerCase() || "unknown";
}

/** Validate that a board URL is accessible and return page title. */
export type BoardValidationResult = {
  boardType: BoardType;
  domain: string;
  url: string;
  accessible: boolean;
  httpStatus: number | null;
  title?: string;
  /** Confidence 0–100 of the board type detection. */
  confidence: number;
  /** Set if the board is quarantined or requires auth. */
  reason?: string;
};

/** Fetch a board page and detect its type + accessibility. */
export async function validateBoardUrl(
  url: string,
  http: ReturnType<typeof import("../network/http-client").createHttpClient>,
  rateLimiter: ReturnType<typeof import("../network/rate-limiter").createRateLimiter>
): Promise<BoardValidationResult> {
  if (!url) {
    return { boardType: "custom", domain: "", url: "", accessible: false, httpStatus: null, confidence: 30, reason: "No URL provided" };
  }

  try {
    const safeUrl = assertSafeUrl(url, true, null).toString();
    const domain = new URL(safeUrl).hostname;
    const decision = rateLimiter.tryAcquire(domain);
    if (!decision.allowed) {
      return { boardType: "custom", domain, url, accessible: false, httpStatus: null, confidence: 30, reason: "Rate limited" };
    }

    const result = await http.fetch(safeUrl, {
      method: "GET",
      headers: { "Accept": "text/html,application/xhtml+xml" },
    });

    let title: string | undefined;
    let accessible = false;
    let reason: string | undefined;

    if (result.status >= 200 && result.status < 300) {
      accessible = true;
      const body = decodeBody(result.body);
      // Extract <title> if present
      const titleMatch = body.match(/<title>([\s\S]*?)<\/title>/i);
      if (titleMatch) {
        title = titleMatch[1].trim().replace(/<[^>]+>/g, " ").trim();
      }

      // Re-detect board type from the fetched page
      const detection = detectBoardTypeFromUrl(url, body);
      // If confidence is low, downgrade
      if (detection.confidence < 50) {
        reason = `Board detection confidence ${detection.confidence}% — may not be a recognized ATS`;
      }
    } else if (result.status === 401 || result.status === 403) {
      accessible = false;
      reason = `Board access denied (HTTP ${result.status}) — may require authentication`;
    } else if (result.status >= 500) {
      accessible = false;
      reason = `Board returned server error (HTTP ${result.status})`;
    } else {
      accessible = false;
      reason = `Board returned HTTP ${result.status}`;
    }

    const detection = detectBoardTypeFromUrl(url);
    return {
      boardType: detection.boardType,
      domain,
      url,
      accessible,
      httpStatus: result.status,
      title,
      confidence: detection.confidence,
      reason,
    };
  } catch (error) {
    return {
      boardType: "custom",
      domain: new URL(url).hostname,
      url,
      accessible: false,
      httpStatus: null,
      confidence: 30,
      reason: `Board validation error: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/** Employer registry entry — mirrors job_search_employers but in-process. */
export type EmployerRegistryEntry = {
  id: string;
  name: string;
  normalizedName: string;
  domain: string;
  atsType: BoardType;
  careerUrls: string[];
  atsBoardIds: Record<BoardType, string>;
  isMonitored: boolean;
  scanIntervalMinutes: number;
  lastScannedAt: string | null;
  lastSuccessAt: string | null;
  consecutiveFailures: number;
  isQuarantined: boolean;
  quarantineReason: string | null;
  priority: number;
  metadata: Record<string, unknown>;
};

/** In-memory employer board registry for Epic 9. */
export class EmployerIntelligence {
  private readonly employers = new Map<string, EmployerRegistryEntry>();
  private readonly validations = new Map<string, BoardValidationResult[]>();

  /** Register a new employer with detected board type. */
  register(entry: EmployerRegistryEntry): void {
    this.employers.set(entry.normalizedName, entry);
  }

  /** Look up an employer by normalized domain or name. */
  lookup(normalizedName: string): EmployerRegistryEntry | null {
    return this.employers.get(normalizedName) ?? null;
  }

  /** Look up by domain. */
  lookupByDomain(domain: string): EmployerRegistryEntry | null {
    for (const entry of this.employers.values()) {
      if (entry.domain === domain) return entry;
    }
    return null;
  }

  /** Record a board validation result. */
  recordValidation(result: BoardValidationResult): void {
    const key = result.url;
    const existing = this.validations.get(key) ?? [];
    this.validations.set(key, [...existing, result]);
    // Keep only last 20 validations per URL
    if (this.validations.get(key)!.length > 20) {
      this.validations.set(key, this.validations.get(key)!.slice(-20));
    }
  }

  /** Get validation history for a URL. */
  getValidations(url: string): BoardValidationResult[] {
    return this.validations.get(url) ?? [];
  }

  /** Get all registered employers. */
  getAll(): EmployerRegistryEntry[] {
    return Array.from(this.employers.values());
  }

  /** Get monitored employers (not quarantined). */
  getMonitored(): EmployerRegistryEntry[] {
    return this.getAll().filter((e) => !e.isQuarantined && e.isMonitored);
  }

  /** Get quarantined employers. */
  getQuarantined(): EmployerRegistryEntry[] {
    return this.getAll().filter((e) => e.isQuarantined);
  }

  /** Update employer scan state after a validation cycle. */
  updateScanState(
    normalizedName: string,
    updates: {
      isMonitored?: boolean;
      lastScannedAt?: string;
      lastSuccessAt?: string;
      consecutiveFailures?: number;
      isQuarantined?: boolean;
      quarantineReason?: string;
      priority?: number;
    }
  ): void {
    const entry = this.lookup(normalizedName);
    if (!entry) return;
    const updated = { ...entry, ...updates };
    this.employers.set(normalizedName, updated);
  }

  /** Compute an employer yield score (0–100) based on validation history. */
  computeEmployerScore(normalizedName: string): { score: number; components: { validations: number; accessible: number; recognizedATS: number; quarantinePenalty: number } } {
    const entry = this.lookup(normalizedName);
    if (!entry) return { score: 0, components: { validations: 0, accessible: 0, recognizedATS: 0, quarantinePenalty: 100 } };

    const validations = this.getValidations(entry.domain ?? "").length;
    const accessible = this.getValidations(entry.domain ?? "").filter((v) => v.accessible).length;
    const recognizedATS = this.getValidations(entry.domain ?? "").filter(
      (v) => v.boardType !== "custom" && v.confidence >= 70
    ).length;

    let quarantinePenalty = 0;
    if (entry.isQuarantined) {
      quarantinePenalty = 40;
    }

    // Score formula: weighted combination
    const total = Math.max(1, validations);
    const score = Math.round(
      (accessible / total) * 60 +  // 60% weight on accessibility
        (recognizedATS / total) * 25 +  // 25% on recognized ATS
        (1 - quarantinePenalty / 100) * 15  // 15% penalty/bonus
    );

    return {
      score,
      components: { validations, accessible, recognizedATS, quarantinePenalty },
    };
  }
}

export function createEmployerIntelligence(): EmployerIntelligence {
  return new EmployerIntelligence();
}