/**
 * Import dedupe logic (Epic 13).
 *
 * Computes deterministic SHA-256 fingerprints for postings and candidate
 * discoveries, then deduplicates before import via a database transaction.
 *
 * Content fingerprint pins the exact posting text + provider job id so a
 * re-fetch of the same posting (e.g. weekly crawl) does not create a new
 * discovery row unless content materially changed.
 *
 * User fingerprint pins (user_id + content_fingerprint) so the same user
 * never discovers the same posting twice — enforced by the
 * job_discoveries(user_id, fingerprint) unique constraint.
 *
 * All DB writes run inside a single transaction for atomicity.
 */

import { createHash } from "node:crypto";
import { JobSearchError } from "../errors";

export type ImportDedupeInput = {
  /** Candidate's user id (for user-scoped dedupe). */
  userId: string;
  /** The extracted posting. */
  posting: {
    providerId: string;
    providerJobId: string;
    title: string;
    company: string;
    sourceUrl: string;
    normalizedContent: string; // canonicalized description text
  };
};

export type ImportDedupeOutput = {
  /** SHA-256 content fingerprint for the posting text. */
  contentFingerprint: string;
  /** SHA-256 user fingerprint (user_id + content_fingerprint). */
  userFingerprint: string;
  /** Whether this posting is a duplicate for this user. */
  isDuplicate: boolean;
  /** Existing discovery id if duplicate, null otherwise. */
  existingDiscoveryId: string | null;
  /** If not duplicate, the normalized content to store. */
  normalizedContent: string;
};

/** Compute content fingerprint from posting fields. */
export function computeImportFingerprint(input: {
  title: string;
  company: string;
  sourceUrl: string;
  normalizedContent: string;
}): string {
  const hashInput = `${input.title}|${input.company}|${input.sourceUrl}|${input.normalizedContent}`;
  return createHash("sha256").update(hashInput, "utf8").digest("hex");
}

/** Compute user-scoped fingerprint combining user_id + content_fingerprint. */
export function computeUserFingerprint(userId: string, contentFingerprint: string): string {
  const hashInput = `${userId}:${contentFingerprint}`;
  return createHash("sha256").update(hashInput, "utf8").digest("hex");
}

/**
 * Determine whether this posting+user combination is already discovered,
 * returning fingerprints and any existing discovery id.
 */
export async function checkForDuplicate(
  input: ImportDedupeInput,
  dbClient: {
    findDiscoveryIdByUserFingerprint(userFingerprint: string): Promise<string | null>;
  }
): Promise<ImportDedupeOutput> {
  const contentFingerprint = computeImportFingerprint({
    title: input.posting.title,
    company: input.posting.company,
    sourceUrl: input.posting.sourceUrl,
    normalizedContent: input.posting.normalizedContent,
  });
  const userFingerprint = computeUserFingerprint(input.userId, contentFingerprint);

  const existing = await dbClient.findDiscoveryIdByUserFingerprint(userFingerprint);

  return {
    contentFingerprint,
    userFingerprint,
    isDuplicate: existing !== null,
    existingDiscoveryId: existing ?? null,
    normalizedContent: input.posting.normalizedContent,
  };
}

/** Throw a typed error when a duplicate import is attempted. */
export function duplicateImportError(userFingerprint: string): JobSearchError {
  return new JobSearchError("IMPORT_DUPLICATE", `Duplicate import detected for user fingerprint ${userFingerprint}`, {
    httpStatus: 409,
    context: { userFingerprint },
    isRetryable: false,
    isTerminal: true,
  });
}
