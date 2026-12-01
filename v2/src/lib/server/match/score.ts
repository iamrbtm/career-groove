/**
 * The match score.
 *
 * Two rules govern everything here:
 *
 * 1. Every signal is measured against what THE POSTING asked for, never
 *    counted off what the user happens to own. Two people with different
 *    inventories are comparable; two postings with different demands are
 *    comparable.
 * 2. A signal the posting never mentions is not evidence against the user, it
 *    is simply unverifiable — so it is weighted out of the arithmetic rather
 *    than scored as a zero. The score is a weighted average over the parts
 *    that could actually be checked, and that coverage is reported with it.
 *
 * The result is a pure function of (posting facts, profile snapshot). Every
 * point traces back to a fact on one side or the other.
 */
import {
  familiesFromPostingTitle,
  TARGET_FAMILIES,
  TRANSFERABLE_FAMILIES,
  type RoleFamily,
} from "#lib/server/match/roles";
import { aliasMatches, detectSkills, SKILL_DICTIONARY, type PostingFacts } from "#lib/server/match/posting-facts";
import type { ProfileSnapshot } from "#lib/server/match/profile";

export const MATCH_MODEL_VERSION = "match-v1";

export type Band = "excellent" | "strong" | "partial" | "weak" | "poor";

export type ComponentBreakdown = {
  key: string;
  label: string;
  earned: number;
  /** The part of this component that could actually be checked. */
  max: number;
  /** The component's full weight, for display. */
  fullMax: number;
  detail: string;
};

export type MatchScore = {
  total: number;
  band: Band;
  version: string;
  components: ComponentBreakdown[];
  reasons: string[];
  gaps: string[];
  improvements: string[];
  confidence: "high" | "medium" | "low";
  /** How much of the posting could be checked at all, 0-1. */
  coverage: number;
  /** False when the posting gave too little to judge. */
  sufficient: boolean;
  summary: string;
};

export const WEIGHTS = {
  role_fit: 25,
  skill_coverage: 30,
  experience: 20,
  credentials: 10,
  practical: 15,
} as const;

/** Scores at or above this import without asking. */
export const AUTO_IMPORT_THRESHOLD = 85;

/** A score we cannot stand behind never reaches the auto-import line. */
export const LOW_CONFIDENCE_CEILING = 84;

/** Below this share of the posting being checkable, refuse to give a number. */
export const MINIMUM_COVERAGE = 0.3;

/** Canonical skills that count as evidence for another canonical skill. */
const RELATED: Record<string, string[]> = {
  SQL: ["Database Design", "PostgreSQL", "MySQL"],
  PostgreSQL: ["Database Design", "SQL"],
  MySQL: ["Database Design", "SQL"],
  "Database Design": ["SQL", "FileMaker"],
  "Excel Reporting": ["Microsoft Excel", "Analytics"],
  Analytics: ["Excel Reporting", "Database Design", "Microsoft Excel"],
  Troubleshooting: ["Hardware Diagnostics", "Incident Management", "Ticketing"],
  "Incident Management": ["Troubleshooting", "Ticketing", "SLA Management"],
  Ticketing: ["Troubleshooting", "Incident Management", "Customer Service"],
  "Customer Service": ["Client Relationship Management", "Account Management", "Phone Systems"],
  "Account Management": ["Customer Service", "Accounts Payable", "Accounts Receivable"],
  "Accounts Payable": ["Bookkeeping", "Account Management"],
  "Phone Systems": ["Customer Service", "Troubleshooting"],
  "Website Maintenance": ["FileMaker", "Custom Software"],
  Implementation: ["Training", "Onboarding", "Documentation"],
  Training: ["Implementation", "Documentation", "Onboarding"],
  Documentation: ["Training"],
  CRM: ["Salesforce", "Customer Service", "Account Management"],
  Salesforce: ["CRM", "Account Management"],
};

const SYNONYM_TOKENS: Record<string, string[]> = {
  application: ["application", "software", "app", "platform"],
  support: ["support", "helpdesk", "help"],
  analyst: ["analyst", "specialist"],
  specialist: ["specialist", "coordinator"],
  implementation: ["implementation", "deployment", "onboarding", "configuration"],
  sql: ["sql", "database", "data", "query"],
  customer: ["customer", "client", "user", "member"],
  desk: ["desk", "support"],
  administrator: ["administrator", "admin", "coordinator"],
  engineer: ["engineer", "developer", "analyst"],
};

type Signal = {
  component: keyof typeof WEIGHTS;
  label: string;
  earned: number;
  max: number;
  /** 0 = unverifiable, 1 = fully checkable, in between = partially checkable. */
  applicable: number;
  reason?: string;
  gap?: string;
  improvement?: string;
};

function normalize(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9+#./-]+/gi, " ").trim();
}

function tokenize(value: string) {
  return normalize(value)
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => token.length >= 3);
}

function tokenMatches(desiredToken: string, postingTokens: Set<string>): boolean {
  if (postingTokens.has(desiredToken)) return true;
  const alternatives = SYNONYM_TOKENS[desiredToken] ?? [];
  return alternatives.some((alternative) => postingTokens.has(alternative));
}

function bandOf(total: number): Band {
  if (total >= 85) return "excellent";
  if (total >= 70) return "strong";
  if (total >= 55) return "partial";
  if (total >= 40) return "weak";
  return "poor";
}

export const BAND_LABELS: Record<Band, string> = {
  excellent: "Excellent match",
  strong: "Strong match",
  partial: "Partial match",
  weak: "Weak match",
  poor: "Poor match",
};

function canonicalSkillsFor(snapshot: ProfileSnapshot) {
  const map = new Map<string, { skill: string; evidence: number; chapter: string | null }>();
  for (const profileSkill of snapshot.skills) {
    const lower = normalize(profileSkill.name);
    const matched = new Set<string>();
    for (const entry of SKILL_DICTIONARY) {
      if (entry.aliases.some((alias) => aliasMatches(lower, alias))) matched.add(entry.name);
    }
    for (const [canonical, relatives] of Object.entries(RELATED)) {
      if (relatives.some((relative) => aliasMatches(lower, relative))) matched.add(canonical);
    }
    if (!matched.size) matched.add(profileSkill.name);
    for (const canonical of matched) {
      const existing = map.get(canonical);
      if (!existing || profileSkill.evidenceStrength > existing.evidence) {
        map.set(canonical, {
          skill: profileSkill.name,
          evidence: profileSkill.evidenceStrength,
          chapter: profileSkill.evidenceChapters[0] ?? null,
        });
      }
    }
  }
  return map;
}

function weightOf(canonical: string): number {
  return SKILL_DICTIONARY.find((entry) => entry.name === canonical)?.weight ?? 1;
}

export function scoreMatch(facts: PostingFacts, snapshot: ProfileSnapshot): MatchScore {
  const signals: Signal[] = [];
  const canonical = canonicalSkillsFor(snapshot);

  /* ---------------------------------------------------------------- role */
  const postingTokens = new Set(tokenize(facts.title));
  let bestTitle = { score: 0, title: "" };
  for (const desired of snapshot.desiredTitles) {
    const desiredTokens = tokenize(desired);
    if (!desiredTokens.length) continue;
    const matched = desiredTokens.filter((token) => tokenMatches(token, postingTokens));
    const score = matched.length / desiredTokens.length;
    if (score > bestTitle.score) bestTitle = { score, title: desired };
  }
  signals.push({
    component: "role_fit",
    label: "Target title",
    earned: bestTitle.score * 8,
    max: 8,
    applicable: snapshot.desiredTitles.length ? 1 : 0,
    reason:
      bestTitle.score >= 0.6
        ? `The title is close to "${bestTitle.title}" (${Math.round(bestTitle.score * 100)}% of the key words).`
        : bestTitle.score > 0
          ? `The title partially matches "${bestTitle.title}".`
          : undefined,
    gap:
      bestTitle.score === 0 && snapshot.desiredTitles.length
        ? `This is not one of your target roles (${snapshot.desiredTitles.join(", ")}).`
        : undefined,
  });

  // Credit roles the user has actually done, not only the ones they wrote
  // down as targets — an office administrator is a fine match for someone
  // with five years of office administration.
  const postingFamilies = familiesFromPostingTitle(facts.title);
  const heldFamilies = new Set(
    Object.entries(snapshot.yearsByFamily)
      .filter(([, years]) => years >= 0.5)
      .map(([family]) => family),
  );
  const heldFamilyHit = postingFamilies.find((family) => heldFamilies.has(family));
  let heldTitleHit: { title: string; score: number } | null = null;
  for (const chapter of snapshot.chapters) {
    const chapterTokens = new Set(tokenize(chapter.title));
    const postingTokenList = tokenize(facts.title);
    if (!postingTokenList.length) continue;
    const overlap = postingTokenList.filter((token) => chapterTokens.has(token)).length / postingTokenList.length;
    if (!heldTitleHit || overlap > heldTitleHit.score) heldTitleHit = { title: chapter.title, score: overlap };
  }
  const heldEarned = heldFamilyHit ? 4 : heldTitleHit && heldTitleHit.score >= 0.5 ? 2 : 0;
  signals.push({
    component: "role_fit",
    label: "Work you have done",
    earned: heldEarned,
    max: 4,
    applicable: snapshot.chapters.length ? 1 : 0,
    reason: heldFamilyHit
      ? `You have ${snapshot.yearsByFamily[heldFamilyHit]?.toFixed(1)} years of ${heldFamilyHit.replace(/_/g, " ")} work.`
      : heldTitleHit && heldTitleHit.score >= 0.5
        ? `You have done this kind of work before ("${heldTitleHit.title}").`
        : undefined,
  });

  const familyHit = postingFamilies.find((family) => TARGET_FAMILIES.includes(family));
  const familyTransfer = postingFamilies.find((family) => TRANSFERABLE_FAMILIES.includes(family));
  signals.push({
    component: "role_fit",
    label: "Role family",
    earned: familyHit ? 5 : familyTransfer ? 1.5 : heldFamilyHit ? 3.5 : 0,
    max: 5,
    applicable: true,
    reason: familyHit ? `It is a ${familyHit.replace(/_/g, " ")} role — the kind you are aiming at.` : undefined,
  });

  const wantsRemote = snapshot.workModes.includes("remote");
  const wantsHybrid = snapshot.workModes.includes("hybrid");
  const wantsOnsite = snapshot.workModes.includes("onsite");
  let workModeEarned = 2;
  if (facts.workMode === "remote") workModeEarned = wantsRemote ? 4 : 3;
  else if (facts.workMode === "hybrid") workModeEarned = wantsHybrid ? 4 : wantsRemote ? 2 : 2.5;
  else if (facts.workMode === "onsite") workModeEarned = wantsOnsite ? 4 : wantsRemote ? 1 : 2.5;
  signals.push({
    component: "role_fit",
    label: "Work mode",
    earned: workModeEarned,
    max: 4,
    applicable: facts.workMode !== null ? 1 : 0,
    reason:
      facts.workMode === "remote" && wantsRemote ? "It is remote, which is what you asked for." : undefined,
    gap:
      facts.workMode === "onsite" && wantsRemote && !wantsOnsite
        ? "This role is on-site and you are only looking for remote work."
        : undefined,
  });

  const residenceText = normalize(
    snapshot.residences.map((residence) => `${residence.city ?? ""} ${residence.region ?? ""}`).join(" "),
  );
  const preferenceText = normalize(snapshot.locationPreference ?? "");
  let locationEarned = 2;
  if (facts.workMode === "remote") locationEarned = 4;
  else if (facts.location) {
    const tokens = normalize(facts.location).split(" ").filter((token) => token.length >= 3);
    locationEarned = tokens.some((token) => residenceText.includes(token) || preferenceText.includes(token)) ? 4 : 1;
  }
  signals.push({
    component: "role_fit",
    label: "Location",
    earned: locationEarned,
    max: 4,
    applicable: facts.workMode === "remote" || facts.location !== null ? 1 : 0,
    gap: locationEarned <= 1 ? `The location (${facts.location}) is not near where you are.` : undefined,
  });

  /* -------------------------------------------------------------- skills */
  const required = facts.requiredSkills;
  const preferred = facts.preferredSkills;

  const resolve = (list: string[]) => {
    let earned = 0;
    let possible = 0;
    const missing: string[] = [];
    const partial: string[] = [];
    const held: string[] = [];
    for (const skill of list) {
      const weight = weightOf(skill);
      possible += weight;
      const exact = canonical.get(skill);
      if (exact) {
        earned += weight * exact.evidence;
        held.push(skill);
      } else {
        const relative = RELATED[skill]?.find((candidate) => canonical.has(candidate));
        if (relative) {
          earned += weight * 0.7 * (canonical.get(relative)?.evidence ?? 0.6);
          partial.push(skill);
        } else {
          missing.push(skill);
        }
      }
    }
    return { earned, possible, missing, partial, held };
  };

  const requiredResult = resolve(required);
  const preferredResult = resolve(preferred);
  const requiredCoverage = requiredResult.possible > 0 ? requiredResult.earned / requiredResult.possible : 1;
  const preferredCoverage =
    preferredResult.possible > 0 ? preferredResult.earned / preferredResult.possible : 1;

  // Coverage only means something once the posting names enough requirements.
  // Below that we do not know what we are missing, so the signal is excluded
  // rather than scored as a zero — otherwise one detected skill the user does
  // not have would read as "you match none of the skills".
  const verifiable = required.length >= 3;
  // A posting that asks for "communication, documentation, Excel" is not
  // telling you much about who fits. The more specific its requirements, the
  // more of the skill weight the signal is allowed to carry.
  const specificity = required.length
    ? required.reduce((sum, skill) => sum + weightOf(skill), 0) / required.length
    : 0;
  const skillApplicability = verifiable ? Math.min(1, specificity / 1.2) : 0;
  signals.push({
    component: "skill_coverage",
    label: "Required skills",
    earned: 22.5 * requiredCoverage,
    max: 22.5,
    applicable: skillApplicability,
    reason: verifiable && requiredResult.held.length
      ? `You have ${requiredResult.held.length} of ${required.length} required skills: ${requiredResult.held.slice(0, 6).join(", ")}.`
      : undefined,
    gap: verifiable && !requiredResult.held.length
      ? `None of the ${required.length} required skills appear in your profile.`
      : undefined,
  });
  signals.push({
    component: "skill_coverage",
    label: "Preferred skills",
    earned: 7.5 * preferredCoverage,
    max: 7.5,
    applicable: preferred.length >= 2 ? 1 : 0,
    reason:
      preferred.length >= 2 && preferredResult.held.length
        ? `You have ${preferredResult.held.length} of ${preferred.length} preferred skills: ${preferredResult.held.slice(0, 5).join(", ")}.`
        : undefined,
  });
  if (required.length && !verifiable) {
    signals.push({
      component: "skill_coverage",
      label: "Skills not verifiable",
      earned: 0,
      max: 0,
      applicable: 1,
      gap: `This posting names only ${required.length} skill requirement${required.length === 1 ? "" : "s"}, so skill coverage could not be checked.`,
    });
  }
  if (requiredResult.partial.length) {
    signals.push({
      component: "skill_coverage",
      label: "Partial skill matches",
      earned: 0,
      max: 0,
      applicable: 1,
      reason: `Partial matches for ${requiredResult.partial.join(", ")} — you list something adjacent (${canonical.get(requiredResult.partial[0])?.skill ?? "a related skill"}).`,
    });
  }
  if (requiredResult.missing.length && verifiable) {
    signals.push({
      component: "skill_coverage",
      label: "Missing skills",
      earned: 0,
      max: 0,
      applicable: 1,
      gap: `Skills this posting asks for that your profile does not show: ${requiredResult.missing.join(", ")}.`,
    });
    for (const missing of requiredResult.missing.slice(0, 3)) {
      const relative = RELATED[missing]?.find((candidate) => canonical.has(candidate));
      signals.push({
        component: "skill_coverage",
        label: `Close: ${missing}`,
        earned: 0,
        max: 0,
        applicable: 1,
        improvement: relative
          ? `Point "${missing}" at your "${canonical.get(relative)?.skill}" experience — it is close but the posting names the other one.`
          : `"${missing}" is a genuine gap for this posting.`,
      });
    }
  }

  /* ---------------------------------------------------------- experience */
  // Experience is judged against the kind of work being applied for, not the
  // user's whole career. Someone with five years of office administration is
  // not thereby an experienced implementation consultant, and saying so would
  // make the score meaningless.
  const primaryFamily =
    postingFamilies.find((family) => TARGET_FAMILIES.includes(family)) ??
    postingFamilies.find((family) => TRANSFERABLE_FAMILIES.includes(family)) ??
    postingFamilies[0];
  const familyYears = snapshot.yearsByFamily[primaryFamily] ?? 0;
  const adjacentYears = Math.min(snapshot.transferableYears * 0.25, 2);
  const relevantYears = familyYears + adjacentYears;
  const familyLabel = primaryFamily.replace(/_/g, " ");
  signals.push({
    component: "experience",
    label: "Years of experience",
    earned: facts.minYears ? Math.min(relevantYears / facts.minYears, 1) * 8 : 0,
    max: 8,
    applicable: facts.minYears !== null ? 1 : 0,
    reason:
      facts.minYears && relevantYears >= facts.minYears
        ? `You have ${familyYears.toFixed(1)} years of ${familyLabel} work` +
          (adjacentYears > 0 ? ` plus ${adjacentYears.toFixed(1)} years of adjacent experience` : "") +
          ` against the ${facts.minYears} this posting asks for.`
        : undefined,
    gap:
      facts.minYears && relevantYears < facts.minYears
        ? `This posting asks for ${facts.minYears} years of ${familyLabel} experience; your profile shows ${familyYears.toFixed(1)} years in that kind of work` +
          (adjacentYears > 0 ? ` plus ${adjacentYears.toFixed(1)} adjacent` : "") +
          "."
        : undefined,
  });

  // Seniority should come from work in the family being applied for, not from
  // the most senior thing the user ever did. "Owner Operator" is a business
  // owner, not evidence that someone is ready for a senior analyst role.
  const targetChapters = snapshot.chapters.filter((chapter) =>
    TARGET_FAMILIES.includes(chapter.effectiveFamily),
  );
  const userSeniority = targetChapters.length
    ? targetChapters.reduce((max, chapter) => Math.max(max, chapter.seniority), 0)
    : snapshot.maxSeniority;
  const seniorityRatio = Math.min(userSeniority / Math.max(1, facts.seniority), 1);
  signals.push({
    component: "experience",
    label: "Seniority",
    earned: seniorityRatio * 6,
    max: 6,
    applicable: 1,
    gap:
      seniorityRatio < 1
        ? `The posting is more senior than the roles you have held (you have reached level ${userSeniority}, it asks for ${facts.seniority}).`
        : undefined,
  });

  const normalizedIndustries = snapshot.industries.map((industry) => normalize(industry));
  let industryEarned = 3;
  if (facts.industry) {
    const exact = normalizedIndustries.includes(normalize(facts.industry));
    const related = normalizedIndustries.some((industry) =>
      industry
        .split(" ")
        .some((word) => word.length > 4 && normalize(facts.industry ?? "").includes(word)),
    );
    industryEarned = exact ? 6 : related ? 4 : 2;
  }
  signals.push({
    component: "experience",
    label: "Industry",
    earned: industryEarned,
    max: 6,
    applicable: facts.industry ? 1 : 0.5,
    reason: industryEarned >= 4 && facts.industry ? `You already work in ${facts.industry}.` : undefined,
    gap: facts.industry && industryEarned < 4 ? `This is a ${facts.industry} role and your saved industries are different.` : undefined,
  });

  /* --------------------------------------------------------- credentials */
  const description = facts.descriptionText.toLowerCase();
  const wantsBachelor = /\bbachelor'?s?\b|\bbachelor\b|\bundergraduate degree\b/.test(description);
  const wantsAssociate = /\bassociate'?s?\b|\bassociate degree\b/.test(description);
  const userDegrees = snapshot.credentials.filter((credential) => credential.kind === "education");
  const hasBachelor = userDegrees.some((credential) => /bachelor/i.test(credential.name));
  const hasAssociate = userDegrees.some((credential) => /associate/i.test(credential.name));
  signals.push({
    component: "credentials",
    label: "Education",
    earned: wantsBachelor
      ? hasBachelor
        ? 6
        : hasAssociate
          ? 3.5
          : 0
      : wantsAssociate
        ? hasBachelor || hasAssociate
          ? 6
          : 0
        : 0,
    max: 6,
    applicable: wantsBachelor || wantsAssociate ? 1 : 0,
    reason: wantsBachelor && hasBachelor ? `You hold a Bachelor's degree (${userDegrees[0]?.issuer ?? "listed in your profile"}).` : undefined,
    gap:
      wantsBachelor && !hasBachelor
        ? "This posting wants a Bachelor's degree and your profile does not list one."
        : wantsAssociate && !hasBachelor && !hasAssociate
          ? "This posting wants an associate degree and your profile does not list one."
          : undefined,
  });

  const certificationNames = snapshot.credentials.filter((credential) => credential.kind !== "education");
  const namedCertifications = detectSkills(description).filter((skill) =>
    /certification|certified|license|cert/i.test(skill),
  );
  signals.push({
    component: "credentials",
    label: "Certifications",
    earned: namedCertifications.length ? (certificationNames.length ? 4 : 0) : 0,
    max: 4,
    applicable: namedCertifications.length > 0 ? 1 : 0,
    gap:
      namedCertifications.length && !certificationNames.length
        ? `It asks for certifications you do not have: ${namedCertifications.join(", ")}.`
        : undefined,
  });

  /* ----------------------------------------------------------- practical */
  signals.push({
    component: "practical",
    label: "Pay",
    earned:
      facts.salaryMax && snapshot.salaryTarget
        ? facts.salaryMax >= snapshot.salaryTarget
          ? 8
          : (facts.salaryMax / snapshot.salaryTarget) * 8
        : 0,
    max: 8,
    applicable: facts.salaryMax !== null && snapshot.salaryTarget !== null ? 1 : 0,
    reason:
      facts.salaryMax && snapshot.salaryTarget && facts.salaryMax >= snapshot.salaryTarget
        ? `The pay (up to $${facts.salaryMax.toLocaleString()}) clears your $${snapshot.salaryTarget.toLocaleString()} target.`
        : undefined,
    gap:
      facts.salaryMax && snapshot.salaryTarget && facts.salaryMax < snapshot.salaryTarget
        ? `The top of the range ($${facts.salaryMax.toLocaleString()}) is below your $${snapshot.salaryTarget.toLocaleString()} target.`
        : undefined,
  });

  signals.push({
    component: "practical",
    label: "Employment type",
    earned:
      facts.employmentType === "full_time" || facts.employmentType === "permanent"
        ? 4
        : facts.employmentType === "contract"
          ? 2.5
          : facts.employmentType === "part_time"
            ? 1.5
            : 0,
    max: 4,
    applicable: facts.employmentType !== null ? 1 : 0,
  });

  const benefitsText = /\b(401k|health|dental|vision|benefits|paid time off|pto|paid leave)\b/i.test(description);
  signals.push({
    component: "practical",
    label: "Benefits",
    earned: benefitsText ? 3 : 0,
    max: 3,
    applicable: benefitsText ? 1 : 0,
  });

  /* ---------------------------------------------------------- penalties */
  let penalty = 0;
  if (facts.redFlags.length) {
    penalty += Math.min(20, 15 + (facts.redFlags.length - 1) * 5);
  }
  if (facts.workMode === "onsite" && wantsRemote && !wantsOnsite && !wantsHybrid) {
    penalty += 8;
  }

  /* ----------------------------------------------------------- role gate */
  // A posting outside the user's lane cannot score as a good match no matter
  // how much generic credit its industry and seniority collect. An unrelated
  // profession is capped at 45; a kind of work the user has actually done but
  // is not targeting is capped at 60. The reason is stated, not hidden.
  const postingIsTarget = postingFamilies.some((family) => TARGET_FAMILIES.includes(family));
  const postingIsHeld = postingFamilies.some((family) => heldFamilies.has(family));
  const roleCap = postingIsTarget ? 100 : postingIsHeld ? 60 : 45;
  const postingFamilyLabel = postingFamilies[0]?.replace(/_/g, " ") ?? "unrelated";
  const roleCapReason = postingIsTarget
    ? null
    : postingIsHeld
      ? `This is ${postingFamilyLabel} work — a kind you have done, but not one you are targeting, so the score is capped at 60.`
      : `This is ${postingFamilyLabel} work, which is not one of the roles you are targeting, so the score is capped at 45.`;

  /* ------------------------------------------------------------- total */
  const applicableSignals = signals.filter((signal) => signal.max > 0 && signal.applicable > 0);
  const earnedTotal = applicableSignals.reduce((sum, signal) => sum + signal.earned * signal.applicable, 0);
  const possibleTotal = applicableSignals.reduce((sum, signal) => sum + signal.max * signal.applicable, 0);
  const fullTotal = Object.values(WEIGHTS).reduce((sum, value) => sum + value, 0);
  const coverage = possibleTotal / fullTotal;
  const sufficient = possibleTotal >= MINIMUM_COVERAGE * fullTotal;

  let total = possibleTotal > 0 ? (earnedTotal / possibleTotal) * 100 : 0;
  total = Math.max(0, Math.min(100, Math.round(total - penalty)));

  const confidence: MatchScore["confidence"] =
    coverage >= 0.8 && facts.readable === "high" ? "high" : coverage >= 0.55 ? "medium" : "low";
  if (confidence === "low" && total > LOW_CONFIDENCE_CEILING) {
    total = LOW_CONFIDENCE_CEILING;
  }
  if (total > roleCap) total = roleCap;

  const components = buildComponents(signals);
  const band = bandOf(total);
  const reasons = dedupe(signals.map((signal) => signal.reason).filter(Boolean) as string[]).slice(0, 8);
  const gaps = dedupe(
    [
      ...signals.map((signal) => signal.gap).filter(Boolean) as string[],
      ...(roleCapReason ? [roleCapReason] : []),
      ...(facts.redFlags.length ? [`Red flags in the posting: ${facts.redFlags.join(", ")}.`] : []),
      ...(facts.readable === "low"
        ? ["The posting is too thin to judge properly, so this is a low-confidence estimate."]
        : []),
      ...(sufficient
        ? []
        : ["This posting does not give enough detail to score properly — treat the number as a rough read."]),
    ],
  ).slice(0, 8);
  const improvements = dedupe(
    signals.map((signal) => signal.improvement).filter(Boolean) as string[],
  ).slice(0, 5);

  return {
    total,
    band,
    version: MATCH_MODEL_VERSION,
    components,
    reasons,
    gaps,
    improvements,
    confidence,
    coverage: Math.round(coverage * 100) / 100,
    sufficient,
    summary: buildSummary(total, band, components, confidence, coverage, sufficient),
  };
}

function buildComponents(signals: Signal[]): ComponentBreakdown[] {
  const keys = Object.keys(WEIGHTS) as Array<keyof typeof WEIGHTS>;
  const labels: Record<keyof typeof WEIGHTS, string> = {
    role_fit: "Role fit",
    skill_coverage: "Skill coverage",
    experience: "Experience",
    credentials: "Credentials",
    practical: "Practical fit",
  };
  return keys.map((key) => {
    const group = signals.filter((signal) => signal.component === key);
    const applicable = group.filter((signal) => signal.max > 0 && signal.applicable > 0);
    const earned = applicable.reduce((sum, signal) => sum + signal.earned * signal.applicable, 0);
    const max = applicable.reduce((sum, signal) => sum + signal.max * signal.applicable, 0);
    return {
      key,
      label: labels[key],
      earned: round(earned),
      max: round(max),
      fullMax: WEIGHTS[key],
      detail:
        max < WEIGHTS[key] - 0.05
          ? `only ${round(max)} of ${WEIGHTS[key]} points could be checked`
          : applicable
              .map((signal) => `${signal.label.toLowerCase()} ${round(signal.earned * signal.applicable)}/${round(signal.max * signal.applicable)}`)
              .join(" · "),
    };
  });
}

function buildSummary(
  total: number,
  band: Band,
  components: ComponentBreakdown[],
  confidence: MatchScore["confidence"],
  coverage: number,
  sufficient: boolean,
): string {
  const weakest = [...components]
    .filter((component) => component.max > 0)
    .sort((a, b) => a.earned / a.max - b.earned / b.max)[0];
  const strongest = [...components]
    .filter((component) => component.max > 0)
    .sort((a, b) => b.earned / b.max - a.earned / a.max)[0];
  const lead =
    weakest && weakest.earned / weakest.max < 0.6
      ? `Your weak spot is ${weakest.label.toLowerCase()} (${weakest.earned}/${weakest.max}).`
      : `Your strongest area is ${strongest?.label.toLowerCase() ?? "role fit"}.`;
  const caveat = sufficient
    ? ""
    : " This posting did not say enough to check properly, so treat it as a rough read.";
  return `${total}/100 — ${BAND_LABELS[band]}. ${lead}${caveat}`;
}

function round(value: number) {
  return Math.round(value * 10) / 10;
}

function dedupe(values: string[]) {
  return [...new Set(values.filter(Boolean))];
}
