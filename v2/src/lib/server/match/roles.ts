/**
 * Role families, synonyms and seniority levels.
 *
 * The single biggest source of false negatives in a job match is treating a
 * job title as the whole story. "Family Room Specialist" at Apple was a
 * technical support role; "Front Desk Student Worker" was support plus
 * software building. The family map is the vocabulary that lets the rest of
 * the model see that.
 */

export const ROLE_FAMILIES = [
  "support",
  "analysis",
  "implementation",
  "technical",
  "administration",
  "customer_service",
  "operations",
  "finance",
  "sales",
  "retail",
  "logistics",
  "education",
  "management",
  "creative",
  "other",
] as const;

export type RoleFamily = (typeof ROLE_FAMILIES)[number];

/** Families that count as the user actually targeting this role. */
export const TARGET_FAMILIES: RoleFamily[] = ["support", "analysis", "implementation", "technical"];

/** Families that transfer into a target role, but at a discount. */
export const TRANSFERABLE_FAMILIES: RoleFamily[] = [
  "customer_service",
  "administration",
  "operations",
  "finance",
  "retail",
  "education",
  "logistics",
];

/**
 * Title keyword -> family. Ordered: the first family whose keyword appears
 * in the title wins for that title, so more specific families come first.
 */
const TITLE_RULES: Array<[RoleFamily, string[]]> = [
  ["support", ["support", "service desk", "help desk", "helpdesk", "hotline", "tier 1", "tier 2", "tier 3", "client support", "customer support", "technical support", "application support", "desktop support", "it support", "care services"]],
  ["implementation", ["implementation", "implementer", "deployment", "onboarding specialist", "solutions consultant", "solution consultant", "installation", "configuration specialist", "technical project"]],
  ["analysis", ["analyst", "analytics", "data analyst", "business analyst", "reporting analyst"]],
  ["technical", ["sql", "developer", "engineer", "programmer", "architect", "devops", "sysadmin", "system administrator", "administrator", "technician", "software", "database", "webmaster"]],
  ["education", ["student worker", "tutor", "teaching", "instructor", "lecturer", "preschool", "teaching assistant"]],
  ["management", ["owner", "manager", "director", "supervisor", "lead", "head of", "chief", "principal"]],
  ["finance", ["teller", "accountant", "accounts payable", "accounts receivable", "bookkeep", "payroll", "audit", "billing", "finance", "financial", "bank", "credit", "loan", "procurement"]],
  ["customer_service", ["customer service", "customer care", "front desk", "reception", "guest services", "ticket", "concierge", "member services", "client services", "patient services"]],
  ["administration", ["office assistant", "administrative", "admin", "executive assistant", "office manager", "coordinator", "secretary"]],
  ["operations", ["operator", "production", "printing", "manufactur", "warehouse", "facilities", "plant", "operations"]],
  ["logistics", ["driver", "delivery", "route", "dispatch", "logistics", "shipping", "transport", "fleet"]],
  ["retail", ["cashier", "deli", "grocery", "store", "retail", "merchandis", "stocking", "shelf"]],
  ["sales", ["sales", "account executive", "business development", "marketing", "promotions", "merchandiser"]],
  ["creative", ["designer", "creative", "photographer", "editor", "writer", "content"]],
];

/**
 * Employer hints for roles whose title does not reveal the family. Kept
 * deliberately empty: guessing that a company implies a job family is the kind
 * of hidden assumption that makes a score unexplainable. If a role needs
 * tagging, the user tags it.
 */
const EMPLOYER_RULES: Array<[RoleFamily, string[]]> = [];

/** Titles whose family cannot be read from the title at all. */
export const TITLE_FAMILY_OVERRIDES: Record<string, RoleFamily> = {
  "role not provided": "other",
  "prep guy": "other",
};

export function familyFromTitle(title: string, company = ""): RoleFamily {
  const cleanTitle = title.trim().toLowerCase();
  const override = TITLE_FAMILY_OVERRIDES[cleanTitle];
  if (override) return override;
  for (const [family, keywords] of TITLE_RULES) {
    if (keywords.some((keyword) => cleanTitle.includes(keyword))) return family;
  }
  for (const [family, keywords] of EMPLOYER_RULES) {
    if (keywords.some((keyword) => company.toLowerCase().includes(keyword))) return family;
  }
  return "other";
}

/**
 * Families a posting title belongs to. A title can span several
 * ("Customer Support Specialist" is support AND customer service).
 */
export function familiesFromPostingTitle(title: string): RoleFamily[] {
  const clean = title.toLowerCase();
  const families: RoleFamily[] = [];
  for (const [family, keywords] of TITLE_RULES) {
    if (keywords.some((keyword) => clean.includes(keyword))) families.push(family);
  }
  return families.length ? families : ["other"];
}

/** Level 0 (student) to 4 (owner/manager). */
export function seniorityOf(title: string): number {
  const clean = title.toLowerCase();
  if (/\b(owner|president|chief|director|vp|vice president)\b/.test(clean)) return 4;
  if (/\b(manager|supervisor|lead|principal)\b/.test(clean)) return 3;
  if (/\b(senior|sr\.|specialist|coordinator|analyst|engineer|technician)\b/.test(clean)) return 2;
  if (/\b(assistant|associate|junior|jr\.|rep|representative)\b/.test(clean)) return 1;
  if (/\b(student|intern|trainee|cashier|clerk|driver)\b/.test(clean)) return 0;
  return 1;
}

/** Words that mean "needs more experience than you have". */
export const SENIORITY_WORDS: Array<[RegExp, number]> = [
  [/\b(principal|staff|lead|director|head of|vp)\b/, 4],
  [/\b(senior|sr\.?|iii)\b/, 3],
  [/\b(ii)\b/, 2],
  [/\b(junior|jr\.?|entry[- ]level|intern)\b/, 1],
];

export function postingSeniority(title: string): number {
  const clean = title.toLowerCase();
  for (const [pattern, level] of SENIORITY_WORDS) {
    if (pattern.test(clean)) return level;
  }
  return 2;
}

/**
 * Skills that reveal the kind of work a chapter actually was, when the title
 * does not say. A title like "Family Room Specialist" tells you nothing; the
 * skills "Technical Troubleshooting" and "Hardware Diagnostics" attached to it
 * tell you it was technical support.
 *
 * A family needs at least two distinct hints and a strict majority before it
 * is inferred — a single "customer service" line in a sales role must not
 * turn that role into support work.
 */
export const SKILL_FAMILY_HINTS: Array<{ family: RoleFamily; skills: string[] }> = [
  {
    family: "support",
    skills: [
      "technical support",
      "tech support",
      "desktop support",
      "application support",
      "customer support",
      "troubleshooting",
      "hardware diagnostics",
      "help desk",
      "helpdesk",
      "incident management",
      "sla",
      "customer education",
      "technical assistance",
      "conflict de-escalation",
    ],
  },
  {
    family: "analysis",
    skills: ["sql", "data analysis", "analytics", "reporting", "excel reporting", "business analysis", "database design", "kpi"],
  },
  {
    family: "implementation",
    skills: ["implementation", "deployment", "onboarding", "configuration", "training", "documentation", "rollout"],
  },
  {
    family: "technical",
    skills: ["software development", "programming", "api", "linux", "database administration", "web development", "devops"],
  },
  {
    family: "administration",
    skills: ["data entry", "scheduling", "office administration", "calendar management", "records management"],
  },
  {
    family: "finance",
    skills: ["accounts payable", "accounts receivable", "bookkeeping", "payroll", "billing", "general ledger"],
  },
  {
    family: "customer_service",
    skills: ["customer service", "client relationship management", "front desk", "reception", "concierge"],
  },
  {
    family: "operations",
    skills: ["operations management", "process improvement", "inventory management", "workflow"],
  },
];

export function familyFromSkillNames(
  skillNames: string[],
): { family: RoleFamily; evidence: string[] } | null {
  const counts = new Map<RoleFamily, string[]>();
  for (const name of skillNames) {
    const lower = name.toLowerCase();
    for (const hint of SKILL_FAMILY_HINTS) {
      if (hint.skills.some((skill) => lower.includes(skill))) {
        const evidence = counts.get(hint.family) ?? [];
        evidence.push(name);
        counts.set(hint.family, evidence);
      }
    }
  }
  const ranked = [...counts.entries()].sort((a, b) => b[1].length - a[1].length);
  const best = ranked[0];
  const second = ranked[1];
  if (!best || best[1].length < 2) return null;
  if (second && second[1].length >= best[1].length) return null;
  return { family: best[0], evidence: best[1] };
}

/**
 * Years of experience a posting asks for, from phrases like "3+ years",
 * "5 years of experience", "minimum 2 years".
 */
export function postingMinYears(text: string): number | null {
  const patterns = [
    /(\d{1,2})\s*\+\s*(?:-\s*\d{1,2}\s*)?(?:years|yrs)/i,
    /(?:minimum|min\.?|at least|over|more than)\s*(?:of\s*)?(\d{1,2})\s*(?:years|yrs)/i,
    /(\d{1,2})\s*(?:years|yrs)\s*(?:of\s*)?(?:relevant\s*)?experience/i,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) {
      const years = Number.parseInt(match[1], 10);
      if (Number.isFinite(years) && years > 0 && years < 40) return years;
    }
  }
  return null;
}
