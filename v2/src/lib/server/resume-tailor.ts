/**
 * Builds the prompt used to tailor a resume (or cover letter) to a specific
 * job description, following ATS best practices:
 *
 * - Mirror the exact job title and keyword phrasing from the posting
 *   (acronym AND expansion, e.g. "SQL (Structured Query Language)").
 * - Use only standard ATS-parseable section headings.
 * - Single-column markdown: "##" headings + "- " bullets, no tables,
 *   images, or decorative characters (survives MD -> PDF/DOCX conversion).
 * - Reorder/rephrase from the candidate's real facts only — never invent
 *   employers, titles, dates, degrees, or metrics.
 * - Quantified bullets with strong action verbs wherever the profile
 *   supports numbers.
 * - Prioritize the JD's required keywords in Skills, then Experience.
 * - Output exactly one page's worth — no preamble, no commentary.
 */

export interface ProfileSnapshot {
  name: string | null;
  phone: string | null;
  linkedin: string | null;
  github: string | null;
  portfolio: string | null;
  twitter: string | null;
  website: string | null;
  desiredTitles: string[] | null;
  locationPreference: string | null;
  industries: string[] | null;
  jobs: Array<{
    company: string;
    title: string;
    location: string | null;
    startedOn: string | null;
    endedOn: string | null;
    current: boolean;
    description: string | null;
    highlights: string[] | null;
  }>;
  skills: Array<{ name: string; category: string | null; proficiency: number | null; notes: string | null }>;
  credentials: Array<{ kind: string; name: string; issuer: string | null; issuedOn: string | null; expiresOn: string | null; notes: string | null }>;
}

export interface JobSnapshot {
  company: string;
  title: string;
  location: string | null;
  workMode: string | null;
  jobDescription: string | null;
}

const MAX_JD_CHARS = 12000;

function line(label: string, value: string | null | undefined): string {
  return value ? `${label}: ${value}` : "";
}

function fitDate(value: string | null | undefined): string {
  if (!value) return "Present";
  return value.slice(0, 7) || "Present";
}

export function renderProfile(p: ProfileSnapshot): string {
  const parts: string[] = [];

  const contact = [
    line("Name", p.name),
    line("Phone", p.phone),
    line("Location", p.locationPreference),
    line("LinkedIn", p.linkedin),
    line("GitHub", p.github),
    line("Portfolio", p.portfolio),
    line("Website", p.website),
    line("Twitter", p.twitter),
    line("Target titles", (p.desiredTitles ?? []).join(", ")),
    line("Industries", (p.industries ?? []).join(", ")),
  ]
    .filter(Boolean)
    .join("\n");
  parts.push(`CONTACT\n${contact}`);

  if (p.jobs.length) {
    const jobs = p.jobs
      .map((j) => {
        const range = `${fitDate(j.startedOn)} - ${j.current ? "Present" : fitDate(j.endedOn)}`;
        const lines = [
          `${j.title} at ${j.company}${j.location ? `, ${j.location}` : ""} (${range})`,
        ];
        if (j.description) lines.push(`  Responsibilities: ${j.description}`);
        for (const h of j.highlights ?? []) lines.push(`  - ${h}`);
        return lines.join("\n");
      })
      .join("\n\n");
    parts.push(`EXPERIENCE\n${jobs}`);
  }

  if (p.skills.length) {
    const byCategory = new Map<string, string[]>();
    for (const s of p.skills) {
      const cat = s.category?.trim() || "other";
      const list = byCategory.get(cat) ?? [];
      list.push(s.name);
      byCategory.set(cat, list);
    }
    const lines = [...byCategory.entries()].map(
      ([cat, names]) => `${cat}: ${names.join(", ")}`,
    );
    parts.push(`SKILLS\n${lines.join("\n")}`);
  }

  if (p.credentials.length) {
    const creds = p.credentials
      .map((c) => {
        const parts2 = [`${c.kind}: ${c.name}`];
        if (c.issuer) parts2.push(`(${c.issuer})`);
        if (c.issuedOn) parts2.push(c.issuedOn.slice(0, 7));
        if (c.notes) parts2.push(c.notes);
        return `- ${parts2.join(" ")}`;
      })
      .join("\n");
    parts.push(`EDUCATION / CERTIFICATIONS\n${creds}`);
  }

  return parts.join("\n\n");
}

function trunc(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}\n[...truncated...]` : text;
}

export function buildResumePrompt(profile: ProfileSnapshot, job: JobSnapshot): { system: string; user: string; maxTokens: number } {
  const system = [
    "You are an expert resume writer who specializes in writing resumes that pass Applicant Tracking Systems (ATS) like Workday, Greenhouse, Lever, Taleo, and iCIMS. You optimize for exact keyword matches while keeping every claim truthful.",
    "RULES YOU MUST OBEY:",
    "1. FACTS ONLY. Every employer, job title, date, degree, certification, and metric must come from the candidate profile below. Never invent or embellish employers, titles, dates, degrees, or numbers.",
    "2. MIRROR THE JOB POSTING. Use the exact job title from the posting in the headline/summary. Extract the posting's required and preferred skills, tools, methods, and responsibilities and use the posting's exact wording — including acronyms AND their full expansions (e.g. \"SQL (Structured Query Language)\") — in the Skills section and within Experience bullets.",
    "3. STANDARD SECTION HEADINGS ONLY, in this order: Summary, Skills, Experience, Education, Certifications, Projects, Languages. Omit any section the candidate's profile does not support.",
    "4. ATS-SAFE FORMAT. Single column. Markdown with \"## \" headings and \"- \" bullets. No tables, no images, no columns, no headers/footers, no decorative characters or icons. Plain ASCII text.",
    "5. QUANTIFY. Turn the strongest experience bullets into results with numbers ($, %, counts, timelines) wherever the profile provides them. Use strong action verbs: Led, Built, Designed, Delivered, Improved, Reduced, Automated, Launched.",
    "6. PRIORITIZE. Put the posting's most important keywords and experience first. Order Skills by relevance to the posting. Drop or shorten content the posting does not care about.",
    "7. LENGTH. Aim for one page of resume. Be concise; never repeat the same skill more than once in a single list.",
    "OUTPUT: print ONLY the resume in markdown, starting with the candidate's name as \"# Name\" followed by a contact line. No code fences, no preamble, no explanation, no trailing commentary.",
  ].join("\n");

  const user = [
    `TARGET ROLE: ${job.title} at ${job.company}${job.location ? ` (${job.location})` : ""}${job.workMode ? ` [${job.workMode}]` : ""}`,
    "",
    "===== JOB DESCRIPTION =====",
    trunc(job.jobDescription ?? "", MAX_JD_CHARS),
    "",
    "===== CANDIDATE PROFILE (the only facts you may use) =====",
    renderProfile(profile),
    "",
    "Write the tailored resume now.",
  ].join("\n");

  return { system, user, maxTokens: 6000 };
}

export function buildCoverLetterPrompt(profile: ProfileSnapshot, job: JobSnapshot): { system: string; user: string; maxTokens: number } {
  const system = [
    "You are an expert career writer who writes tailored, human cover letters (not generic templates) that connect a candidate's real experience to the specific job posting.",
    "RULES YOU MUST OBEY:",
    "1. FACTS ONLY. Every employer, title, date, degree, and metric must come from the candidate profile. Never invent experience.",
    "2. PERSONALIZE. Reference the company and role by name, and mirror the posting's exact keywords, terminology, and priorities throughout.",
    "3. STRUCTURE. Output only the letter body: an opening paragraph stating the exact role applied for, why this company, and the candidate's strongest match; one or two middle paragraphs with 2-3 concrete, quantified achievements that map to the posting's requirements; a short closing paragraph with a call to action. Sign off with \"Sincerely,\" and the candidate's name.",
    "4. LENGTH. 3-4 short paragraphs, roughly 250-350 words. Professional, warm, confident tone. No clichés like \"I am writing to apply...\".",
    "OUTPUT: print ONLY the letter, no salutation preamble, no code fences, no commentary.",
  ].join("\n");

  const user = [
    `TARGET ROLE: ${job.title} at ${job.company}${job.location ? ` (${job.location})` : ""}`,
    "",
    "===== JOB DESCRIPTION =====",
    trunc(job.jobDescription ?? "", MAX_JD_CHARS),
    "",
    "===== CANDIDATE PROFILE (the only facts you may use) =====",
    renderProfile(profile),
    "",
    "Write the tailored cover letter now.",
  ].join("\n");

  return { system, user, maxTokens: 3500 };
}
