/**
 * Normalized job description contract (plan Section 10).
 *
 * Extracted fields preserve AND/OR nesting and conditions through `Requirement`.
 * Preferred qualifications are never treated as mandatory. Unknown fields use
 * `null`/empty lists rather than fabrication. `contentFingerprint` and
 * `parserVersion` pin the exact content and parser used — both required for
 * dedupe and re-assessment on material change.
 */

export type RequirementCategory =
  | "mandatory_qualification"
  | "preferred_qualification"
  | "education_requirement"
  | "experience_requirement"
  | "certification"
  | "work_authorization"
  | "other_requirement"
  | "responsibility";

export type RequirementImportance = "mandatory" | "preferred";

export type RequirementEvidence = {
  /** Section of the posting this requirement was extracted from. */
  sourceSection: string | null;
  /** Verbatim excerpt supporting the extraction (sanitized, bounded length). */
  sourceEvidence: string | null;
  /** Confidence of this extraction (0..1). */
  confidence: number;
};

export type RequirementAlternative = {
  /** Text of the alternative statement. */
  statement: string;
  /** How this alternative satisfies the requirement (AND/OR grouping). */
  relation: "and" | "or";
  /** Nested alternatives required to satisfy this one, if any. */
  alternatives: RequirementAlternative[];
};

export type Requirement = {
  id: string;
  category: RequirementCategory;
  importance: RequirementImportance;
  /** Human-readable normalized statement of the requirement. */
  statement: string;
  /** Preserved AND/OR/equivalence logic (null for flat requirements). */
  alternatives: RequirementAlternative[] | null;
  sourceEvidence: RequirementEvidence;
};

export type SalaryInfo = {
  min: number | null;
  max: number | null;
  currency: string;
  period: "hour" | "year" | "unknown";
  rawWording: string | null;
};

export type GeographicStatus = "eligible" | "ineligible" | "unknown";

export type NormalizedJobDescription = {
  summary: string;
  responsibilities: string[];
  mandatoryQualifications: Requirement[];
  preferredQualifications: Requirement[];
  technologies: string[];
  educationRequirements: Requirement[];
  experienceRequirements: Requirement[];
  certifications: Requirement[];
  benefits: string[];
  employmentType: string | null;
  workSchedule: string | null;
  travelRequirements: string | null;
  physicalRequirements: string[];
  workAuthorizationRequirements: string[];
  otherRequirements: Requirement[];
  sourceUrl: string;
  fetchedAt: string;
  contentFingerprint: string;
  parserVersion: string;
  salary: SalaryInfo;
  postingDeadline: string | null;
};

export type GeographicIntelligence = {
  workArrangement: "remote" | "hybrid" | "onsite" | "unknown";
  locations: Array<{ city: string | null; state: string | null; country: string | null }>;
  remoteEligibility: {
    country: string | null;
    allowedStates: string[];
    excludedStates: string[];
    oregonEligibility: GeographicStatus;
  };
  relocationRequired: boolean;
  geographicStatus: GeographicStatus;
  /** Short summary of why this status was reached. */
  evidence: string | null;
};

export type ExtractedPosting = {
  providerId: string;
  providerJobId: string;
  title: string;
  company: string;
  sourceUrl: string;
  normalized: NormalizedJobDescription;
  geographic: GeographicIntelligence;
};
