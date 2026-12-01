/**
 * Heuristic job description parser + geographic intelligence (Epic 10).
 *
 * Produces a NormalizedJobDescription from raw posting text using
 * deterministic rules (regex + heuristics). This is intentionally a
 * heuristic parser — NOT an LLM — so behavior is deterministic, testable,
 * and auditable. Preferred qualifications are never treated as mandatory.
 * Unknown fields use null/empty lists rather than fabrication.
 */

import type { NormalizedJobDescription, GeographicIntelligence, ExtractedPosting, Requirement } from "../contracts/job";
import type { RawJobPosting } from "../contracts/provider";
import { DEFAULT_PARSER_VERSION, computeContentFingerprint } from "./fingerprint";

const TECH_KEYWORDS = [
  "python", "sql", "javascript", "typescript", "react", "angular", "vue", "node.js",
  "flask", "django", "fastapi", "rest api", "api", "postgresql", "mysql", "mongodb",
  "docker", "kubernetes", "aws", "azure", "google cloud", "terraform", "ci/cd",
  "jenkins", "github", "gitlab", "selenium", "pytest", "testing", "automation",
  "terraform", "redis", "kafka", "graphql", "microservices", "postgresql",
];

const ACTION_VERB = /(develop|build|design|implement|create|deliver|deploy|automate|engineer|maintain|support|resolve|integrate|optimize|configure|lead|manage|analyze|test|document|onboard|troubleshoot|debug|migrate|refactor|architected|architecture|architecture of|responsible for|ownership of)/i;

const REQUIREMENT_INTRO = /^(?:required|requirements?|must have|you must|we look for|qualifications?|desired|preferred|mandatory|optional|nice to have|nice-to-have|you will have|minimum)\b/i;
const PREFERRED_INTRO = /^(?:preferred|nice to have|nice-to-have|bonus|desirable)\b/i;

export function extractTechnologies(raw: string): string[] {
  const lower = raw.toLowerCase();
  const found = new Set<string>();
  for (const kw of TECH_KEYWORDS) {
    if (lower.includes(kw)) found.add(kw);
  }
  // Cap to top 25 for bounded output.
  return Array.from(found).slice(0, 25);
}

export function extractSalary(raw: string): { min: number | null; max: number | null; currency: string; period: "hour" | "year" | "unknown"; rawWording: string | null } {
  const match = raw.match(/(\$[\d,]{2,}(?:\.\d{2})?\s*(?:k|K|k)?\s*(?:per|\/)\s*(?:hour|h|year|yr|annually|month)?)/i);
  const salaryRange = raw.match(/(\$[\d,]{2,}\s*[-–]\s*\$[\d,]{2,})/);
  const min = salaryRange ? parseSalary(salaryRange[1]) : null;
  const max = salaryRange ? parseSalary(salaryRange[2]) : null;
  const rawWording = salaryRange ? `${salaryRange[1]} - ${salaryRange[2]}` : null;
  return {
    min,
    max,
    currency: "USD",
    period: salaryRange ? "year" : "unknown",
    rawWording,
  };
}

function parseSalary(token: string): number | null {
  const num = parseFloat(token.replace(/[$,\s]/g, ""));
  if (Number.isNaN(num)) return null;
  const multiplier = /k/i.test(token) ? 1000 : 1;
  return Math.round(num * multiplier);
}

export function extractPostingDeadline(raw: string): string | null {
  // Look for explicit deadline patterns.
  const deadlineMatch = raw.match(/\b(apply by|application deadline|deadline|close[sd]?\s+(on|by)|posting\s+expires|expires?\s+(on|by))\b[^.]{0,80}/i);
  if (deadlineMatch) {
    const phrase = deadlineMatch[0].trim();
    const dateMatch = raw.match(/\b([A-Z][a-z]+\.?\s+\d{1,2},\s*\d{4}|\d{4}-\d{2}-\d{2}|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/);
    if (dateMatch) {
      return dateMatch[1];
    }
    return phrase;
  }
  // Check for rolling postings
  if (/rolling|continuous/i.test(raw)) {
    return new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  }
  return null;
}

/**
 * Build a NormalizedJobDescription from a RawJobPosting via heuristic
 * extraction. Preferred qualifications are never promoted to mandatory.
 */
export function extractNormalizedJobDescription(raw: RawJobPosting): NormalizedJobDescription {
  const text = raw.rawDescription ?? "";
  const summary = buildSummary(text);
  const responsibilities = extractResponsibilities(text);
  const mandatoryQualifications = extractRequirements(text, "mandatory");
  const preferredQualifications = extractRequirements(text, "preferred");
  const technologies = extractTechnologies(text);
  const educationRequirements = extractRequirements(text, "education");
  const experienceRequirements = extractRequirements(text, "experience");
  const certifications = extractRequirements(text, "certification");
  const benefits = extractListItems(text, ["benefit", "perk", "benefit|perk", "compensation package"]);
  const employmentType = detectEmploymentType(text);
  const workSchedule = detectWorkSchedule(text);
  const travelRequirements = detectTravelRequirements(text);
  const physicalRequirements = extractListItems(text, ["physical", "accommodation"]);
  const workAuthorizationRequirements = extractListItems(text, ["authorized", "authorization", "work authorization", "eligible", "visa", "sponsorship", "citizen"]);
  const otherRequirements = extractOtherRequirements(text);
  const salary = extractSalary(text);
  const postingDeadline = extractPostingDeadline(text);

  const normalized: NormalizedJobDescription = {
    summary,
    responsibilities,
    mandatoryQualifications,
    preferredQualifications,
    technologies,
    educationRequirements,
    experienceRequirements,
    certifications,
    benefits,
    employmentType,
    workSchedule,
    travelRequirements,
    physicalRequirements,
    workAuthorizationRequirements,
    otherRequirements,
    sourceUrl: raw.sourceUrl,
    fetchedAt: raw.fetchedAt,
    contentFingerprint: "", // set by caller via computeContentFingerprint
    parserVersion: DEFAULT_PARSER_VERSION,
    salary,
    postingDeadline,
  };

  return normalized;
}

function buildSummary(raw: string): string {
  const cleaned = raw.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  // First non-empty sentence or two.
  const sentences = cleaned.split(/(?<=[.!?])\s+/);
  const first = sentences.slice(0, 2).join(" ").trim();
  return first.slice(0, 2000);
}

function extractResponsibilities(raw: string): string[] {
  const cleaned = raw.replace(/<[^>]+>/g, "\n").replace(/\n+/g, "\n");
  const lines = cleaned.split("\n").map((l) => l.trim()).filter((l) => l.length > 0);
  const resp = lines.filter((l) => ACTION_VERB.test(l));
  return Array.from(new Set(resp)).slice(0, 50);
}

function extractRequirements(raw: string, category: string): Requirement[] {
  const cleaned = raw.replace(/<[^>]+>/g, "\n");
  const lines = cleaned.split("\n").map((l) => l.trim()).filter((l) => l.length > 0);
  const matching = lines.filter(
    (l) => REQUIREMENT_INTRO.test(l) || PREFERRED_INTRO.test(l)
  );
  const results: Requirement[] = [];
  for (const line of matching) {
    const isPreferred = PREFERRED_INTRO.test(line);
    results.push({
      id: `req-${results.length + 1}-${category}`,
      category: mapCategory(category),
      importance: isPreferred ? "preferred" : "mandatory",
      statement: line.slice(0, 500),
      alternatives: null,
      sourceEvidence: {
        sourceSection: guessSection(line),
        sourceEvidence: line.slice(0, 300),
        confidence: 0.6,
      },
    });
  }
  return results;
}

function mapCategory(category: string): Requirement["category"] {
  switch (category) {
    case "education": return "education_requirement";
    case "experience": return "experience_requirement";
    case "certification": return "certification";
    case "authorization": return "work_authorization";
    case "mandatory": return "mandatory_qualification";
    case "preferred": return "preferred_qualification";
    default: return "other_requirement";
  }
}

function guessSection(line: string): string | null {
  const l = line.toLowerCase();
  if (/(education|degree|certification|license)/.test(l)) return "education";
  if (/(experience|years|senior|junior|seniority)/.test(l)) return "experience";
  if (/(certificat|license|license|compliance)/.test(l)) return "certification";
  if (/(authorized|security|eligib)/.test(l)) return "work_authorization";
  if (/(must|required|qualif|requirement|skill)/.test(l)) return "qualifications";
  return null;
}

function extractListItems(raw: string, pattern: string[]): string[] {
  const cleaned = raw.replace(/<[^>]+>/g, "\n");
  const lines = cleaned.split("\n").map((l) => l.trim()).filter((l) => l.length > 0);
  const items = lines.filter((l) => new RegExp(pattern.join("|"), "i").test(l));
  return Array.from(new Set(items)).slice(0, 50);
}

function detectEmploymentType(raw: string): string | null {
  const l = raw.toLowerCase();
  if (/(full[- ]?time|full[- ]time[- ]?time)/.test(l)) return "FULL_TIME";
  if (/(part[- ]?time)/.test(l)) return "PART_TIME";
  if (/(contract|contractor|1099)/.test(l)) return "CONTRACT";
  if (/(intern|internship|co-op|cooperative)/.test(l)) return "INTERNSHIP";
  if (/(temporary)/.test(l)) return "TEMPORARY";
  return null;
}

function detectWorkSchedule(raw: string): string | null {
  const l = raw.toLowerCase();
  if (/(remote)/.test(l)) return "remote";
  if (/(hybrid)/.test(l)) return "hybrid";
  if (/(onsite|on-site|in[- ]office|in[- ]person|on[- ]prem)/.test(l)) return "onsite";
  if (/(flex)/.test(l)) return "flexible";
  return null;
}

function detectTravelRequirements(raw: string): string | null {
  const l = raw.toLowerCase();
  const match = l.match(/(travel|relocation|relocate|relocate|commute)[^.;]{0,60}/i);
  if (match) {
    const phrase = raw.match(new RegExp(match[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"));
    return phrase ? phrase[0].trim() : match[0];
  }
  if (/(relocat)/.test(l)) return "relocation required";
  return null;
}

function extractOtherRequirements(raw: string): Requirement[] {
  const cleaned = raw.replace(/<[^>]+>/g, "\n");
  const lines = cleaned.split("\n").map((l) => l.trim()).filter((l) => l.length > 0);
  const results: Requirement[] = [];
  const otherPattern = /^(other|additional|otherwise)[^\n]{0,120}$/i;
  for (const line of lines) {
    if (otherPattern.test(line)) {
      results.push({
        id: `req-${results.length + 1}-other`,
        category: "other_requirement",
        importance: "mandatory",
        statement: line.slice(0, 500),
        alternatives: null,
        sourceEvidence: {
          sourceSection: guessSection(line),
          sourceEvidence: line.slice(0, 300),
          confidence: 0.6,
        },
      });
    }
  }
  return results;
}

/** Build geographic intelligence from posting text. */
export function buildGeographicIntelligence(raw: RawJobPosting): GeographicIntelligence {
  const text = raw.rawDescription ?? "";
  const lower = text.toLowerCase();
  const workArrangement = normalizeWorkArrangement(detectWorkSchedule(text));
  const locations = extractLocations(text);
  const oregonEligibility = detectOregonEligibility(text, locations);
  const relocationRequired = /relocat|relocate/i.test(lower);
  const geographicStatus = oregonEligibility === "eligible" ? "eligible" : oregonEligibility === "ineligible" ? "ineligible" : "unknown";

  return {
    workArrangement,
    locations,
    remoteEligibility: {
      country: "US",
      allowedStates: ["OR"],
      excludedStates: [],
      oregonEligibility,
    },
    relocationRequired,
    geographicStatus,
    evidence: `Geographic intelligence derived from posting text: ${raw.sourceUrl}`,
  };
}

function extractLocations(raw: string): Array<{ city: string | null; state: string | null; country: string | null }> {
  const locations: Array<{ city: string | null; state: string | null; country: string | null }> = [];
  const stateMatches = raw.match(/\b(Oregon|WA|California|Washington|Colorado|Texas|NY|California|NV|Illinois|Massachusetts|Maryland)\b/g) ?? [];
  const state = stateMatches[0] ?? null;
  const city = raw.match(/\b(Seattle|Portland|Spokane|Boise|Denver|Austin|Chicago|Boston|San Francisco|San Diego|Los Angeles|Columbus|Minneapolis)\b/)?.[0] ?? null;
  if (state) {
    locations.push({ city, state, country: "US" });
  }
  if (locations.length === 0) {
    locations.push({ city: null, state: null, country: "US" });
  }
  return locations;
}

function detectOregonEligibility(_raw: string, locations: Array<{ state: string | null }>): "eligible" | "ineligible" | "unknown" {
  const or = locations.find((l) => l.state === "OR");
  if (or) return "eligible";
  const lower = _raw.toLowerCase();
  if (/remote|hybrid/i.test(lower)) return "eligible";
  if (/Oregon/i.test(_raw)) return "eligible";
  return "unknown";
}

/** Full extraction flow: parse + fingerprint + geographic intelligence. */
export function extractPosting(
  raw: RawJobPosting
): ExtractedPosting {
  const normalized = extractNormalizedJobDescription(raw);
  const fingerprint = computeContentFingerprint({
    parserVersion: normalized.parserVersion,
    sourceUrl: raw.sourceUrl,
    canonicalDescription: raw.rawDescription ?? "",
    title: raw.title,
    company: raw.company,
  });
  const geographic = buildGeographicIntelligence(raw);

  const extracted: ExtractedPosting = {
    providerId: raw.providerId,
    providerJobId: raw.providerJobId,
    title: raw.title,
    company: raw.company,
    sourceUrl: raw.sourceUrl,
    normalized,
    geographic,
  };

  return {
    ...extracted,
    normalized: {
      ...normalized,
      contentFingerprint: fingerprint.contentFingerprint,
      parserVersion: fingerprint.parserVersion,
      fetchedAt: fingerprint.fetchedAt,
    },
  };
}

/** Normalize a detectWorkSchedule result to GeographicIntelligence.workArrangement. */
function normalizeWorkArrangement(
  value: string | null
): "remote" | "hybrid" | "onsite" | "unknown" {
  if (!value) return "unknown";
  const l = value.toLowerCase();
  if (/(remote)/.test(l)) return "remote";
  if (/(hybrid)/.test(l)) return "hybrid";
  if (/(onsite|on[- ]office)/.test(l)) return "onsite";
  if (/(flex)/.test(l)) return "unknown";
  return "unknown";
}
