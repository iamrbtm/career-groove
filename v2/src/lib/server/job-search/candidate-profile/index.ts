/**
 * Candidate profile barrel export (Epic 11).
 */

export { computeSkillEvidence, buildProfileSnapshot, aggregateEvidence, type CandidateEvidenceInput, type SkillEvidenceUpdate, type EvidenceEvaluation } from "./evidence";
export { CandidateProfileManager, createCandidateProfileManager, isSnapshotStale, type SnapshotStore } from "./snapshot";
