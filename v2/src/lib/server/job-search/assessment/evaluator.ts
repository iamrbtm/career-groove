/**
 * Qualification assessment evaluator (Epic 12).
 *
 * Evaluates QualificationAssessment against candidate profile evidence
 * and produces a deterministic assessment status, fit score, and
 * recommendation. No LLM is used — all scoring is rule-based.
 */

import type {
  QualificationAssessment,
  ProfileSnapshot,
  RequirementResult,
  AssessmentStatus,
} from "../contracts/assessment";

export type RequirementEvaluationInput = {
  requirementId: string;
  category: string;
  importance: "mandatory" | "preferred";
  statement: string;
  sourceEvidence?: string | null;
  confidence?: number;
};

/** Evaluate a single requirement against candidate skill evidence. */
export function evaluateRequirement(
  input: RequirementEvaluationInput,
  evidenceStrengthBySkill: Record<string, number>,
  availableSkills: string[]
): RequirementResult {
  const requirementId = input.requirementId;
  const category = input.category;
  const importance = input.importance;
  const statement = input.statement;

  const matchingSkills = availableSkills.filter((s) =>
    statement.toLowerCase().includes(s.toLowerCase())
  );

  let status: "met" | "not_met" | "unknown" = "not_met";
  let confidence = 0;
  let rationale = "requirement not evaluated";

  if (matchingSkills.length === 0) {
    status = "not_met";
    confidence = 0;
    rationale = "no matching skill found in candidate evidence";
  } else {
    const bestStrength = Math.max(
      ...matchingSkills.map((s) => evidenceStrengthBySkill[s] ?? 0),
      0
    );
    status = bestStrength >= 0.6 ? "met" : "not_met";
    confidence = Math.round(bestStrength * 100);
    rationale = status === "met"
      ? `met via skill "${matchingSkills[0]}" (strength ${bestStrength})`
      : `not met: best skill "${matchingSkills[0]}" has strength ${bestStrength}`;
  }

  const result: RequirementResult = {
    requirementId,
    category,
    importance,
    status,
    evidence: [rationale],
    confidence,
  };

  return result;
}

/**
 * Evaluate a QualificationAssessment against candidate evidence and
 * produce the final status, fit score, and recommendation.
 */
export function evaluateQualificationAssessment(
  assessment: QualificationAssessment,
  evidenceStrengthBySkill: Record<string, number>,
  availableSkills: string[]
): QualificationAssessment {
  const mandatoryResults = assessment.results.filter(
    (r) => r.importance === "mandatory"
  );
  const preferredResults = assessment.results.filter(
    (r) => r.importance === "preferred"
  );

  const mandatoryCount = mandatoryResults.length;
  const mandatoryMetCount = mandatoryResults.filter(
    (r) => r.status === "met"
  ).length;
  const allMandatoryMet = mandatoryMetCount === mandatoryCount;

  const fitScore = Math.round(
    (mandatoryMetCount / Math.max(1, mandatoryCount)) * 100
  );

  const meetsThreshold = fitScore >= 70;
  const status: AssessmentStatus =
    mandatoryCount === 0
      ? "unknown"
      : allMandatoryMet && meetsThreshold
        ? "qualified"
        : "below_threshold";

  const recommendation: QualificationAssessment["recommendation"] =
    status === "qualified"
      ? "accept"
      : status === "below_threshold"
        ? "reject"
        : "review";

  const rationale = `mandatory=${mandatoryMetCount}/${mandatoryCount} fitScore=${fitScore} status=${status} recommendation=${recommendation}`;

  return {
    ...assessment,
    mandatoryMet: mandatoryMetCount,
    mandatoryCount,
    allMandatoryMet,
    fitScore,
    meetsThreshold,
    status,
    recommendation,
    rationale,
  };
}
