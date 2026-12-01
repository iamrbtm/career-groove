/**
 * Assessment and evidence contracts (plan Sections 7, 11).
 */

import type { JobState } from "./state";

/* ---------- Evidence ---------- */

export type ProfileSnapshotVersion = {
  /** Monotonic version of the user's profile snapshot. */
  version: number;
  /** ISO timestamp of when this snapshot was assembled. */
  createdAt: string;
  /** Correlation ID of the assessment that produced this snapshot. */
  correlationId: string;
  /** Content hash of the profile snapshot for change detection. */
  fingerprint: string;
};

export type ProfileSkill = {
  id: string;
  name: string;
  category: string;
  proficiency: number;
  /** Chapter IDs where this skill was evidenced. */
  evidenceChapters: string[];
  /** Strength of evidence for this skill (0..1). */
  evidenceStrength: number;
};

export type ProfileChapter = {
  id: string;
  title: string;
  company: string;
  from: string | null;
  to: string | null;
  months: number;
  family: string;
  taggedFamily: string | null;
  inferredFamily: string | null;
  inferredEvidence: string[];
  effectiveFamily: string;
  familySource: "tag" | "skills" | "title" | "other";
  seniority: number;
  skills: string[];
};

export type ProfileSnapshot = {
  userId: string;
  version: number;
  createdAt: string;
  correlationId: string;
  skills: ProfileSkill[];
  chapters: ProfileChapter[];
  /** Additional profile fields as needed. */
  [key: string]: unknown;
};

/* ---------- Assessment ---------- */

export type RequirementResultStatus = "met" | "not_met" | "unknown";

export type RequirementResult = {
  requirementId: string;
  category: string;
  importance: "mandatory" | "preferred";
  status: RequirementResultStatus;
  /** Evidence supporting this status. */
  evidence: string[];
  /** Confidence of this result (0..1). */
  confidence: number;
};

export type AssessmentStatus = "qualified" | "below_threshold" | "unknown" | "failed";

export type QualificationAssessment = {
  providerId: string;
  providerJobId: string;
  profileSnapshotVersion: ProfileSnapshotVersion;
  /** ISO timestamp of this assessment. */
  assessedAt: string;
  correlationId: string;
  results: RequirementResult[];
  /** Number of mandatory requirements. */
  mandatoryCount: number;
  /** Number of met mandatory requirements. */
  mandatoryMet: number;
  /** Overall fit score (0..100). */
  fitScore: number;
  /** Status derived from the rules in plan Section 7. */
  status: AssessmentStatus;
  /** Whether all mandatory requirements are met. */
  allMandatoryMet: boolean;
  /** Whether the score meets the threshold (>=70%). */
  meetsThreshold: boolean;
  /** Overall recommendation. */
  recommendation: "accept" | "reject" | "review";
  /** Human-readable explanation. */
  rationale: string;
};

export type AssessmentRequest = {
  providerId: string;
  providerJobId: string;
  correlationId: string;
  runId: string | null;
};

export type AssessmentResult = {
  assessment: QualificationAssessment;
  /** Correlation ID for the run. */
  correlationId: string;
  runId: string | null;
};