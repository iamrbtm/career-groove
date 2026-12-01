/**
 * Content fingerprinting (Epic 10).
 *
 * Produces a deterministic SHA-256 content fingerprint for a posting's
 * normalized description, pinned to a parser version. Used for dedupe,
 * change detection, and re-assessment on material change (plan Section 13).
 *
 * No AI / LLM is used — fingerprint is purely structural so behavior is
 * fully deterministic and reproducible.
 */

import { createHash } from "node:crypto";

export type FingerprintInput = {
  /** Parser version that produced this fingerprint (e.g. "heuristic:v1"). */
  parserVersion: string;
  /** Source URL for attribution. */
  sourceUrl: string;
  /** Canonicalized description text to hash. */
  canonicalDescription: string;
  /** Optional title/company for extra context. */
  title?: string;
  company?: string;
};

export type FingerprintOutput = {
  /** SHA-256 hex digest of canonical description + parserVersion. */
  contentFingerprint: string;
  parserVersion: string;
  /** Fetched timestamp. */
  fetchedAt: string;
};

/** Canonicalize description text before hashing: lowercase, collapse whitespace, strip HTML. */
export function canonicalizeDescription(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Hash a fingerprint input into a contentFingerprint + parserVersion pair. */
export function computeContentFingerprint(input: FingerprintInput): FingerprintOutput {
  const hashInput = `${input.parserVersion}|${input.sourceUrl}|${input.canonicalDescription}`;
  const contentFingerprint = createHash("sha256").update(hashInput, "utf8").digest("hex");
  return {
    contentFingerprint,
    parserVersion: input.parserVersion,
    fetchedAt: new Date().toISOString(),
  };
}

/** Default parser version used by the heuristic parser. */
export const DEFAULT_PARSER_VERSION = "heuristic:v1";

export function createFingerprintInput(overrides: Partial<FingerprintInput>): FingerprintInput {
  return {
    parserVersion: DEFAULT_PARSER_VERSION,
    sourceUrl: "",
    canonicalDescription: "",
    title: undefined,
    company: undefined,
    ...overrides,
  };
}
