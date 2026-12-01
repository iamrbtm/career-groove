/**
 * Posting facts — everything we can read off a job posting, deterministically.
 *
 * The score is only as explainable as these facts, so they are extracted with
 * rules rather than guessed. Where rules cannot see something, the fact is
 * `null` and the score says so — a missing fact is reported, not invented.
 *
 * Matching is word-boundary based. Substring matching is not acceptable here:
 * "pos" would match "position", "purpose" and "possible", which once made every
 * posting in the corpus look like it required POS systems.
 */
import { postingMinYears, postingSeniority } from "#lib/server/match/roles";

export type PostingFacts = {
  title: string;
  company: string;
  location: string | null;
  workMode: "remote" | "hybrid" | "onsite" | null;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string;
  /** True when the figure came from an hourly rate and was annualised. */
  salaryHourly: boolean;
  seniority: number;
  minYears: number | null;
  requiredSkills: string[];
  preferredSkills: string[];
  industry: string | null;
  employmentType: string | null;
  redFlags: string[];
  descriptionText: string;
  /** How much of the posting could be read at all. */
  readable: "high" | "medium" | "low";
};

/**
 * Canonical skill names with the words that mean the same thing. Weight is how
 * much this skill tells you about fit: a named database is strong evidence, a
 * "communication" line is almost none. Only skills a support/analyst posting is
 * likely to name belong here.
 */
export const SKILL_DICTIONARY: Array<{ name: string; aliases: string[]; weight: number }> = [
  { name: "SQL", aliases: ["sql", "structured query language", "t-sql", "pl/sql"], weight: 1.6 },
  { name: "PostgreSQL", aliases: ["postgresql", "postgres"], weight: 1.3 },
  { name: "MySQL", aliases: ["mysql", "mariadb"], weight: 1.2 },
  { name: "Microsoft Excel", aliases: ["microsoft excel", "excel", "advanced excel"], weight: 1.1 },
  { name: "VBA", aliases: ["vba", "visual basic", "excel macros"], weight: 1.0 },
  { name: "Salesforce", aliases: ["salesforce", "sfdc", "salesforce lightning"], weight: 1.5 },
  { name: "ServiceNow", aliases: ["servicenow"], weight: 1.5 },
  { name: "Zendesk", aliases: ["zendesk"], weight: 1.2 },
  { name: "Freshdesk", aliases: ["freshdesk", "freshservice"], weight: 1.2 },
  { name: "SAP", aliases: ["sap"], weight: 1.3 },
  { name: "Workday", aliases: ["workday"], weight: 1.3 },
  { name: "Oracle", aliases: ["oracle"], weight: 1.2 },
  { name: "MS Office", aliases: ["ms office", "microsoft office", "office suite"], weight: 0.7 },
  { name: "Google Workspace", aliases: ["google workspace", "g suite", "google apps"], weight: 0.7 },
  { name: "QuickBooks", aliases: ["quickbooks"], weight: 1.1 },
  { name: "NetSuite", aliases: ["netsuite"], weight: 1.2 },
  { name: "Yardi", aliases: ["yardi"], weight: 1.3 },
  { name: "Power BI", aliases: ["power bi", "powerbi"], weight: 1.3 },
  { name: "Tableau", aliases: ["tableau"], weight: 1.3 },
  { name: "Looker", aliases: ["looker"], weight: 1.2 },
  { name: "REST API", aliases: ["rest api", "rest apis", "api integration", "web services"], weight: 1.1 },
  { name: "Python", aliases: ["python"], weight: 1.2 },
  { name: "JavaScript", aliases: ["javascript", "js"], weight: 1.1 },
  { name: "TypeScript", aliases: ["typescript"], weight: 1.1 },
  { name: "React", aliases: ["react", "react.js", "reactjs"], weight: 1.1 },
  { name: "Linux", aliases: ["linux", "unix"], weight: 1.1 },
  { name: "Windows Server", aliases: ["windows server", "active directory", "group policy"], weight: 1.2 },
  { name: "Azure", aliases: ["azure"], weight: 1.3 },
  { name: "AWS", aliases: ["aws", "amazon web services"], weight: 1.3 },
  { name: "JIRA", aliases: ["jira", "confluence", "atlassian"], weight: 1.1 },
  { name: "Agile", aliases: ["agile", "scrum", "kanban", "sprint"], weight: 0.8 },
  { name: "Documentation", aliases: ["documentation", "process documentation", "technical writing", "knowledge base"], weight: 0.8 },
  { name: "Training", aliases: ["training", "user training", "onboarding training", "coaching"], weight: 0.8 },
  { name: "Onboarding", aliases: ["onboarding", "offboarding"], weight: 0.8 },
  { name: "Implementation", aliases: ["implementation", "deploy", "rollout"], weight: 1.0 },
  { name: "Troubleshooting", aliases: ["troubleshooting", "debugging", "root cause", "diagnostics"], weight: 1.3 },
  { name: "Ticketing", aliases: ["ticketing", "ticket system", "ticket management", "helpdesk queue"], weight: 1.1 },
  { name: "Incident Management", aliases: ["incident management", "incident response", "escalation"], weight: 1.1 },
  { name: "SLA Management", aliases: ["sla", "service level agreement", "service level"], weight: 1.0 },
  { name: "CRM", aliases: ["crm", "salesforce service cloud", "hubspot"], weight: 1.0 },
  { name: "Account Management", aliases: ["account management", "account manager", "client management"], weight: 1.0 },
  { name: "Customer Service", aliases: ["customer service", "customer support", "client service", "customer care"], weight: 1.0 },
  { name: "Phone Systems", aliases: ["phone system", "telephony", "voip", "pbx", "ivr"], weight: 1.0 },
  { name: "POS Systems", aliases: ["point of sale", "pos system", "pos application", "pos"], weight: 1.1 },
  { name: "Hardware Diagnostics", aliases: ["hardware diagnostics", "hardware troubleshooting", "peripherals", "device troubleshooting"], weight: 1.2 },
  { name: "Website Maintenance", aliases: ["website maintenance", "web maintenance", "web hosting"], weight: 1.0 },
  { name: "Database Design", aliases: ["database design", "database administration", "database management", "dba"], weight: 1.3 },
  { name: "FileMaker", aliases: ["filemaker"], weight: 1.1 },
  { name: "Accounts Payable", aliases: ["accounts payable", "invoice processing", "vendor management"], weight: 1.1 },
  { name: "Bookkeeping", aliases: ["bookkeeping", "book keeping", "general ledger"], weight: 1.1 },
  { name: "Data Entry", aliases: ["data entry", "data processing", "records management"], weight: 0.7 },
  { name: "Inventory", aliases: ["inventory", "stock control", "merchandising"], weight: 0.7 },
  { name: "Scheduling", aliases: ["scheduling", "appointment scheduling", "calendar management"], weight: 0.7 },
  { name: "Microsoft Teams", aliases: ["microsoft teams", "teams"], weight: 0.6 },
  { name: "Slack", aliases: ["slack"], weight: 0.6 },
  { name: "Excel Reporting", aliases: ["excel reporting", "reporting", "financial reporting", "dashboards"], weight: 1.0 },
  { name: "Analytics", aliases: ["analytics", "data analysis", "business analysis", "kpi"], weight: 1.0 },
  { name: "Testing", aliases: ["testing", "quality assurance", "qa", "test cases"], weight: 0.7 },
  { name: "Project Management", aliases: ["project management", "project coordinator", "pmp"], weight: 0.8 },
  { name: "Technical Support", aliases: ["technical support", "tech support", "desktop support", "it support", "application support", "help desk"], weight: 1.5 },
  { name: "Customer Support", aliases: ["customer support", "client support", "member support", "user support"], weight: 1.2 },
];

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const aliasPatterns = new Map<string, RegExp>();

/** Compile an alias into a whole-word pattern, once per alias. */
function aliasPattern(alias: string): RegExp {
  const key = alias.toLowerCase().trim();
  let pattern = aliasPatterns.get(key);
  if (!pattern) {
    pattern = new RegExp(`(?<![a-z0-9])${escapeRegExp(key)}(?![a-z0-9])`, "i");
    aliasPatterns.set(key, pattern);
  }
  return pattern;
}

/** True when `alias` appears in `text` as a whole word or phrase. */
export function aliasMatches(text: string, alias: string): boolean {
  return aliasPattern(alias).test(text);
}

const REQUIRED_HEADINGS = [
  "requirements",
  "required",
  "qualifications",
  "minimum qualifications",
  "must have",
  "must-have",
  "what you need",
  "what you'll need",
  "who you are",
  "skills",
  "basic qualifications",
];

const PREFERRED_HEADINGS = [
  "nice to have",
  "nice-to-have",
  "preferred",
  "preferred qualifications",
  "bonus",
  "bonus points",
  "extra credit",
  "desirable",
  "great to have",
  "plus",
];

const RED_FLAG_TERMS = [
  "commission only",
  "unpaid",
  "1099 only",
  "training fee",
  "easy money",
  "urgent hiring",
  "must pay",
  "telegram",
  "whatsapp",
  "work from home no experience",
  "no experience needed",
];

function splitLines(text: string) {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/^[ \t*•\-–—]+/, "").replace(/[ \t]+/g, " ").trim())
    .filter(Boolean);
}

function sectionOf(lines: string[], headings: string[], stopHeadings: string[]): string[] {
  const start = lines.findIndex((line) =>
    headings.some((heading) => line.toLowerCase().includes(heading)),
  );
  if (start < 0) return [];
  const collected: string[] = [];
  for (const line of lines.slice(start + 1)) {
    const lower = line.toLowerCase();
    if (stopHeadings.some((heading) => lower.includes(heading))) break;
    if (REQUIRED_HEADINGS.includes(lower) && collected.length) break;
    collected.push(line);
    if (collected.join(" ").length > 4000) break;
  }
  return collected;
}

export function detectSkills(text: string): string[] {
  const found: string[] = [];
  for (const entry of SKILL_DICTIONARY) {
    if (entry.aliases.some((alias) => aliasMatches(text, alias))) found.push(entry.name);
  }
  return found;
}

function toNumber(raw: string | undefined, thousands?: string): number {
  if (!raw) return 0;
  const base = Number(raw.replace(/,/g, ""));
  return thousands?.toLowerCase() === "k" ? base * 1000 : base;
}

/**
 * Salary extraction. Returns annual figures: an hourly rate is multiplied by
 * 2080 hours so it can be compared with the user's annual target. A "$13"
 * pulled out of unrelated text is discarded rather than read as $13/year.
 */
export function detectSalary(text: string): {
  min: number | null;
  max: number | null;
  currency: string;
  hourly: boolean;
} {
  const currency = text.includes("£") ? "GBP" : text.includes("€") ? "EUR" : "USD";
  const clean = text.replace(/[ \u00a0]+/g, " ").replace(/,/g, "");

  const hourlyRange = clean.match(
    /\$\s*(\d{2,3}(?:\.\d{1,2})?)\s*(?:-|–|—|to)\s*\$?\s*(\d{2,3}(?:\.\d{1,2})?)\s*(?:\/|per\s*)\s*(?:hour|hr|hourly)/i,
  );
  if (hourlyRange) {
    const min = Math.round(Number(hourlyRange[1]) * 2080);
    const max = Math.round(Number(hourlyRange[2]) * 2080);
    if (min >= 20000 && max >= min) return { min, max, currency, hourly: true };
  }
  const hourlySingle = clean.match(
    /\$\s*(\d{2,3}(?:\.\d{1,2})?)\s*(?:\/|per\s*)\s*(?:hour|hr|hourly)/i,
  );
  if (hourlySingle) {
    const value = Math.round(Number(hourlySingle[1]) * 2080);
    if (value >= 20000) return { min: value, max: value, currency, hourly: true };
  }

  const annualRange = clean.match(
    /\$\s*(\d{2,3}(?:\.\d{1,2})?)\s*(k)?\s*(?:-|–|—|to)\s*\$?\s*(\d{2,3}(?:\.\d{1,2})?)\s*(k)?/i,
  );
  if (annualRange) {
    const min = toNumber(annualRange[1], annualRange[2]);
    const max = toNumber(annualRange[3], annualRange[4]);
    if (min >= 20000 && max >= min) return { min, max, currency, hourly: false };
  }

  const annualSingle = clean.match(/\$\s*(\d{2,3}(?:\.\d{1,2})?)\s*(k)?(?![\d.])/i);
  if (annualSingle) {
    const value = toNumber(annualSingle[1], annualSingle[2]);
    if (value >= 20000 && value <= 2000000) {
      return { min: value, max: value, currency, hourly: false };
    }
  }

  return { min: null, max: null, currency, hourly: false };
}

export function detectWorkMode(text: string, location: string | null): "remote" | "hybrid" | "onsite" | null {
  const lower = text.toLowerCase();
  if (/\bhybrid\b/.test(lower)) return "hybrid";
  if (/\bremote\b|\bwork from home\b|\btelecommute\b|\banywhere\b/.test(lower)) return "remote";
  if (/\bon[- ]?site\b|\bin[- ]office\b|\bin person\b/.test(lower)) return "onsite";
  if (location && /\bremote\b/i.test(location)) return "remote";
  return null;
}

export function detectIndustry(text: string): string | null {
  const lower = text.toLowerCase();
  const map: Array<[string, string[]]> = [
    ["Healthcare Technology", ["healthcare it", "health tech", "healthcare technology", "hospital", "patient care", "medical software"]],
    ["Higher Education", ["higher education", "university", "college", "academic"]],
    ["Educational Technology (EdTech)", ["edtech", "student services", "learning management"]],
    ["Financial Technology (FinTech)", ["fintech", "financial technology", "banking", "financial services", "lending", "payments"]],
    ["E-Commerce", ["ecommerce", "e-commerce", "online retail", "marketplace"]],
    ["Software Development", ["saas", "software development", "software company", "platform engineering", "developer platform"]],
    ["Government Technology", ["government technology", "govtech", "public sector technology", "state agency", "municipal it"]],
    ["Business Consulting", ["consulting", "professional services"]],
    ["Manufacturing Technology", ["manufacturing technology", "factory it", "plant it"]],
    ["Logistics and Transportation", ["logistics", "fleet", "transportation", "warehouse", "freight"]],
  ];
  for (const [industry, keywords] of map) {
    if (keywords.some((keyword) => lower.includes(keyword))) return industry;
  }
  return null;
}

export function detectEmploymentType(text: string): string | null {
  const lower = text.toLowerCase();
  if (/\bpart[- ]?time\b/.test(lower)) return "part_time";
  if (/\bcontract\b|\btemporary\b|\bcontractor\b|\bc2c\b/.test(lower)) return "contract";
  if (/\bfull[- ]?time\b/.test(lower)) return "full_time";
  if (/\bpermanent\b/.test(lower)) return "permanent";
  return null;
}

export function extractPostingFacts(input: {
  title: string;
  company: string;
  location?: string | null;
  description: string;
}): PostingFacts {
  const text = input.description || "";
  const lines = splitLines(text);
  const lower = text.toLowerCase();

  const requiredSection = sectionOf(lines, REQUIRED_HEADINGS, PREFERRED_HEADINGS);
  const preferredSection = sectionOf(lines, PREFERRED_HEADINGS, REQUIRED_HEADINGS);

  const requiredText = requiredSection.join("\n");
  const preferredText = preferredSection.join("\n");

  // With no explicit section, every detected skill counts as required. If a
  // section exists but yields nothing recognisable, fall back to the whole
  // posting rather than reporting "no requirements" for a 9,000-character
  // support description that plainly names Salesforce and CRM.
  const sectionSkills = requiredSection.length ? detectSkills(requiredText) : [];
  const requiredSkills = sectionSkills.length >= 2 ? sectionSkills : detectSkills(text);
  const preferredSkills = requiredSection.length
    ? detectSkills(preferredText).filter((skill) => !requiredSkills.includes(skill))
    : [];

  const salary = detectSalary(text);
  const readable: PostingFacts["readable"] =
    text.length > 900 && requiredSkills.length >= 2
      ? "high"
      : text.length > 350
        ? "medium"
        : "low";

  return {
    title: input.title,
    company: input.company,
    location: input.location ?? null,
    workMode: detectWorkMode(text, input.location ?? null),
    salaryMin: salary.min,
    salaryMax: salary.max,
    salaryCurrency: salary.currency,
    salaryHourly: salary.hourly,
    seniority: postingSeniority(input.title),
    minYears: postingMinYears(text),
    requiredSkills,
    preferredSkills,
    industry: detectIndustry(text),
    employmentType: detectEmploymentType(text),
    redFlags: RED_FLAG_TERMS.filter((term) => lower.includes(term)),
    descriptionText: text,
    readable,
  };
}