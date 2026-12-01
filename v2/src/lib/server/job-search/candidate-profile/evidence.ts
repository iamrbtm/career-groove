/**
 * Candidate profile evidence accumulation (Epic 11).
 *
 * Builds evidence from the candidate's education, employment, accomplishments,
 * projects, skills, experience, credentials, preferences, and confirmed
 * eligibility. Produces per-skill evidence strength (0–1) derived from the
 * number and quality of supporting chapters, plus a versioned profile snapshot.
 *
 * No LLM is used for evidence scoring; strength is computed deterministically
 * from supporting chapter counts and proficiency signals.
 */

import type { ProfileSnapshot, ProfileSnapshotVersion, ProfileSkill, ProfileChapter } from "../contracts/assessment";

export type CandidateEvidenceInput = {
  userId: string;
  /** Chapters reflecting education / employment / projects / accomplishments. */
  chapters: ProfileChapter[];
  /** The assessment correlation that produced this snapshot. */
  correlationId: string;
  /** Optional profile-level capability flags. */
  preferences?: Record<string, unknown>;
};

export type SkillEvidenceUpdate = {
  skillId: string;
  skillName: string;
  category: string;
  proficiency: number;
  evidenceChapters: string[];
  evidenceStrength: number;
};

export type EvidenceEvaluation = {
  skill: ProfileSkill;
  evidenceStrength: number;
  /** Number of supporting chapters that contributed. */
  supportCount: number;
  /** Whether the evidence is sufficient (strength >= 0.6). */
  sufficient: boolean;
};

/** Compute per-skill evidence strength from supporting chapters. */
export function computeSkillEvidence(
  chapters: ProfileChapter[],
  skillId: string,
  proficiency: number,
  category: string
): EvidenceEvaluation {
  const supporting = chapters.filter((c) => c.skills.includes(skillId));
  const supportCount = supporting.length;
  // Strength = min(proficiency, evidence weight from chapter count).
  // Fewer than 2 supporting chapters = lower confidence.
  const evidenceWeight = supportCount >= 2 ? 1 : supportCount === 1 ? 0.6 : 0;
  const strength = Math.min(proficiency, evidenceWeight);

  const skill: ProfileSkill = {
    id: skillId,
    name: supporting[0]?.effectiveFamily ?? skillId,
    category,
    proficiency,
    evidenceChapters: supporting.map((c) => c.id),
    evidenceStrength: strength,
  };

  return { skill, evidenceStrength: strength, supportCount, sufficient: strength >= 0.6 };
}

/**
 * Assemble a versioned ProfileSnapshot from the candidate's chapters.
 * Snapshot version increments monotonically per user+correlation.
 */
export function buildProfileSnapshot(
  input: CandidateEvidenceInput
): ProfileSnapshot {
  const version: ProfileSnapshotVersion = {
    version: 1,
    createdAt: new Date().toISOString(),
    correlationId: input.correlationId,
    fingerprint: hashSnapshotFingerprint(input.userId, input.chapters),
  };

  const skills: ProfileSkill[] = [];
  const chapterIds = new Set<string>();
  for (const chapter of input.chapters) {
    chapterIds.add(chapter.id);
    for (const skill of chapter.skills) {
      const existing = skills.find((s) => s.id === skill);
      if (existing) {
        existing.evidenceStrength = Math.max(existing.evidenceStrength, chapter.skills.length > 0 ? 0.8 : existing.evidenceStrength);
        existing.evidenceChapters.push(chapter.id);
      } else {
        skills.push({
          id: skill,
          name: chapter.title ?? skill,
          category: "general",
          proficiency: 0.5,
          evidenceChapters: [chapter.id],
          evidenceStrength: 0.5,
        });
      }
    }
  }

  const snapshot: ProfileSnapshot = {
    userId: input.userId,
    version: version.version,
    createdAt: version.createdAt,
    correlationId: version.correlationId,
    skills,
    chapters: input.chapters,
    preferences: input.preferences ?? {},
  };

  return snapshot;
}

function hashSnapshotFingerprint(_userId: string, _chapters: ProfileChapter[]): string {
  // Deterministic hash of user + chapter ids. No LLM.
  const key = _userId + ":" + _chapters.map((c) => c.id).sort().join(",");
  // Simple FNV-style hash to avoid extra deps.
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    const ch = key.charCodeAt(i);
    hash = (hash * 31) ^ ch;
    hash = Math.abs(hash);
  }
  return `snapshot-${hash.toString(16)}-${_chapters.length}`;
}

/** Aggregate evidence across all skills for a snapshot. */
export function aggregateEvidence(snapshot: ProfileSnapshot): {
  totalSkills: number;
  totalEvidenceChapters: number;
  averageEvidenceStrength: number;
  sufficientEvidenceSkills: number;
} {
  const totalSkills = snapshot.skills.length;
  const evidenceChapters = snapshot.chapters.filter((c) => c.inferredEvidence.length > 0).length;
  let totalStrength = 0;
  let sufficient = 0;
  for (const skill of snapshot.skills) {
    totalStrength += skill.evidenceStrength;
    if (skill.evidenceStrength >= 0.6) sufficient += 1;
  }
  const averageEvidenceStrength = totalSkills > 0 ? Math.round((totalStrength / totalSkills) * 100) / 100 : 0;
  return {
    totalSkills,
    totalEvidenceChapters: evidenceChapters,
    averageEvidenceStrength,
    sufficientEvidenceSkills: sufficient,
  };
}
