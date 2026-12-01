/**
 * Profile snapshot — the user's facts, assembled fresh for every score.
 *
 * This is what makes the number fluid: nothing here is cached as a constant,
 * so a skill added, a chapter tagged, a title changed or a salary target
 * raised is reflected the next time a posting is scored.
 */
import { and, eq } from "drizzle-orm";
import { db } from "#lib/server/db";
import {
  contacts,
  credentials,
  jobSkills,
  jobs,
  profiles,
  residences,
  skills,
} from "#lib/server/db/schema";
import {
  familyFromSkillNames,
  familyFromTitle,
  seniorityOf,
  TARGET_FAMILIES,
  TRANSFERABLE_FAMILIES,
  type RoleFamily,
} from "#lib/server/match/roles";

export type ProfileSkill = {
  id: string;
  name: string;
  category: string;
  proficiency: number;
  /** Titles of the work chapters that prove this skill. */
  evidenceChapters: string[];
  /** 1 = proved by a chapter, 0.6 = listed only. */
  evidenceStrength: number;
};

export type ProfileChapter = {
  id: string;
  title: string;
  company: string;
  from: string | null;
  to: string | null;
  months: number;
  /** Family read from the title alone. */
  family: RoleFamily;
  /** User-supplied family tag wins over everything else. */
  taggedFamily: RoleFamily | null;
  /** Family inferred from the skills attached to this chapter. */
  inferredFamily: RoleFamily | null;
  /** Skills that produced the inference, for the explanation. */
  inferredEvidence: string[];
  /** The family the score actually uses. */
  effectiveFamily: RoleFamily;
  familySource: "tag" | "skills" | "title";
  seniority: number;
  skills: string[];
};

export type ProfileSnapshot = {
  userId: string;
  name: string | null;
  desiredTitles: string[];
  workModes: string[];
  salaryTarget: number | null;
  locationPreference: string | null;
  industries: string[];
  skills: ProfileSkill[];
  chapters: ProfileChapter[];
  credentials: { kind: string; name: string; issuer: string | null }[];
  residences: { city: string | null; region: string | null; country: string | null }[];
  contacts: { name: string; company: string | null }[];
  targetFamilies: RoleFamily[];
  /** Years in the families the user is targeting. */
  targetYears: number;
  /** Years in adjacent families, discounted to 50%. */
  transferableYears: number;
  totalYears: number;
  maxSeniority: number;
  yearsByFamily: Record<string, number>;
};

function monthsBetween(from: string | null, to: string | null, current: boolean): number {
  if (!from) return 0;
  const start = new Date(from);
  const end = to ? new Date(to) : new Date();
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 0;
  const months = (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth());
  return Math.max(0, months);
}

/**
 * A family tag the user can set on a work chapter, stored in the chapter's
 * metadata. The Apple "Family Room Specialist" role is technical support; no
 * keyword on that title says so.
 */
export function taggedFamilyOf(metadata: Record<string, unknown> | null): RoleFamily | null {
  const tagged = metadata?.supportFamily;
  return typeof tagged === "string" ? (tagged as RoleFamily) : null;
}

export async function buildProfileSnapshot(userId: string): Promise<ProfileSnapshot> {
  const [profileRow] = await db.select().from(profiles).where(eq(profiles.userId, userId)).limit(1);
  const skillRows = await db.select().from(skills).where(eq(skills.userId, userId));
  const chapterRows = await db.select().from(jobs).where(eq(jobs.userId, userId));
  const linkRows = await db
    .select({ jobId: jobSkills.jobId, skillId: jobSkills.skillId, skillName: skills.name })
    .from(jobSkills)
    .innerJoin(skills, eq(jobSkills.skillId, skills.id))
    .innerJoin(jobs, eq(jobSkills.jobId, jobs.id))
    .where(eq(jobs.userId, userId));
  const credentialRows = await db.select().from(credentials).where(eq(credentials.userId, userId));
  const residenceRows = await db.select().from(residences).where(eq(residences.userId, userId));
  const contactRows = await db.select().from(contacts).where(eq(contacts.userId, userId));

  const linksByChapter = new Map<string, string[]>();
  const chaptersBySkill = new Map<string, string[]>();
  const chapterTitle = new Map(chapterRows.map((row) => [row.id, row.title]));
  for (const link of linkRows) {
    const chapterList = linksByChapter.get(link.jobId) ?? [];
    chapterList.push(link.skillName);
    linksByChapter.set(link.jobId, chapterList);
    const skillList = chaptersBySkill.get(link.skillId) ?? [];
    skillList.push(chapterTitle.get(link.jobId) ?? "");
    chaptersBySkill.set(link.skillId, skillList);
  }

  const profileSkills: ProfileSkill[] = skillRows.map((skill) => {
    const evidenceChapters = (chaptersBySkill.get(skill.id) ?? []).filter(Boolean);
    return {
      id: skill.id,
      name: skill.name,
      category: skill.category,
      proficiency: skill.proficiency,
      evidenceChapters,
      evidenceStrength: evidenceChapters.length ? 1 : 0.6,
    };
  });

  const chapters: ProfileChapter[] = chapterRows.map((chapter) => {
    const taggedFamily = taggedFamilyOf(chapter.metadata);
    const chapterSkills = linksByChapter.get(chapter.id) ?? [];
    const titleFamily = familyFromTitle(chapter.title, chapter.company);
    // The title wins when it says something. Skills are only consulted when
    // the title is uninformative ("Family Room Specialist" at Apple), because
    // a role called "Owner Operator" is a business owner even if it lists
    // "Software Development" among its duties.
    const inferred = titleFamily === "other" ? familyFromSkillNames(chapterSkills) : null;
    const effectiveFamily = taggedFamily ?? inferred?.family ?? titleFamily;
    return {
      id: chapter.id,
      title: chapter.title,
      company: chapter.company,
      from: chapter.startedOn,
      to: chapter.endedOn,
      months: monthsBetween(chapter.startedOn, chapter.endedOn, chapter.current),
      family: titleFamily,
      taggedFamily,
      inferredFamily: inferred?.family ?? null,
      inferredEvidence: inferred?.evidence ?? [],
      effectiveFamily,
      familySource: taggedFamily ? "tag" : inferred ? "skills" : "title",
      seniority: seniorityOf(chapter.title),
      skills: chapterSkills,
    };
  });

  const yearsByFamily: Record<string, number> = {};
  let targetYears = 0;
  let transferableYears = 0;
  let totalYears = 0;
  for (const chapter of chapters) {
    const years = chapter.months / 12;
    totalYears += years;
    const family = chapter.effectiveFamily;
    yearsByFamily[family] = (yearsByFamily[family] ?? 0) + years;
    if (TARGET_FAMILIES.includes(family)) targetYears += years;
    else if (TRANSFERABLE_FAMILIES.includes(family)) transferableYears += years * 0.5;
  }

  return {
    userId,
    name: profileRow?.name ?? null,
    desiredTitles: profileRow?.desiredTitles ?? [],
    workModes: profileRow?.workModes ?? [],
    salaryTarget: profileRow?.salaryTarget ?? null,
    locationPreference: profileRow?.locationPreference ?? null,
    industries: profileRow?.industries ?? [],
    skills: profileSkills,
    chapters,
    credentials: credentialRows.map((row) => ({
      kind: row.kind,
      name: row.name,
      issuer: row.issuer,
    })),
    residences: residenceRows.map((row) => ({
      city: row.city,
      region: row.region,
      country: row.country,
    })),
    contacts: contactRows.map((row) => ({ name: row.name, company: row.company })),
    targetFamilies: TARGET_FAMILIES,
    targetYears: Number(targetYears.toFixed(2)),
    transferableYears: Number(transferableYears.toFixed(2)),
    totalYears: Number(totalYears.toFixed(2)),
    maxSeniority: chapters.reduce((max, chapter) => Math.max(max, chapter.seniority), 0),
    yearsByFamily: Object.fromEntries(
      Object.entries(yearsByFamily).map(([key, value]) => [key, Number(value.toFixed(2))]),
    ),
  };
}

/** Years of evidence a family gives, preferring the user's own tag. */
export function yearsForFamily(snapshot: ProfileSnapshot, family: RoleFamily): number {
  return snapshot.yearsByFamily[family] ?? 0;
}
