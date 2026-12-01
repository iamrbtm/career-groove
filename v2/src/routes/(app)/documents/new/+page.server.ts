import { redirect } from "@sveltejs/kit";
import { and, eq } from "drizzle-orm";
import { db } from "#lib/server/db";
import { applications } from "#lib/server/db/schema";
import { createDocument } from "#lib/server/documents";
import { getProfile, listCredentials, listJobs, listSkills } from "#lib/server/profile";
import { aiCompleteStrict } from "#lib/server/ai";
import {
  buildCoverLetterPrompt,
  buildResumePrompt,
  type ProfileSnapshot,
} from "#lib/server/resume-tailor";

export async function load({ locals, url }: { locals: App.Locals; url: URL }) {
  const user = locals.user!;
  const preselectedId = url.searchParams.get("applicationId") ?? "";
  const [profile, apps] = await Promise.all([
    getProfile(user.id, user.name),
    db
      .select({ id: applications.id, company: applications.company, title: applications.title })
      .from(applications)
      .where(eq(applications.userId, user.id)),
  ]);
  return { profile, applications: apps, preselectedId };
}

function value(form: FormData, key: string) {
  return String(form.get(key) ?? "").trim();
}
function optional(form: FormData, key: string) {
  return value(form, key) || null;
}

export const actions = {
  create: async ({ request, locals }: { request: Request; locals: App.Locals }) => {
    const user = locals.user!;
    const form = await request.formData();
    const title = value(form, "title");
    if (!title) return { error: "Title is required." };
    const doc = await createDocument(user.id, {
      applicationId: optional(form, "applicationId"),
      kind: value(form, "kind") || "resume",
      title,
      bodyMarkdown: value(form, "bodyMarkdown"),
    });
    redirect(303, `/documents/${doc.id}`);
  },

  generate: async ({ request, locals }: { request: Request; locals: App.Locals }) => {
    const user = locals.user!;
    const form = await request.formData();
    const kind = value(form, "kind") || "resume";
    const applicationId = optional(form, "applicationId");
    if (!applicationId) {
      return { error: "Pick an application to tailor to first — the job description is needed for keyword matching." };
    }
    if (kind !== "resume" && kind !== "cover_letter") {
      return { error: "AI tailoring is available for resumes and cover letters." };
    }
    const [app] = await db
      .select()
      .from(applications)
      .where(and(eq(applications.id, applicationId), eq(applications.userId, user.id)))
      .limit(1);
    if (!app) return { error: "That application could not be found." };
    if (!app.jobDescription?.trim()) {
      return { error: `This application has no job description yet — add one on the application's page, then try again.` };
    }

    const [profile, jobs, skills, credentials] = await Promise.all([
      getProfile(user.id, user.name),
      listJobs(user.id),
      listSkills(user.id),
      listCredentials(user.id),
    ]);
    const snapshot: ProfileSnapshot = {
      name: profile.name,
      phone: profile.phone,
      linkedin: profile.linkedin,
      github: profile.github,
      portfolio: profile.portfolio,
      twitter: profile.twitter,
      website: profile.website,
      desiredTitles: profile.desiredTitles ?? null,
      locationPreference: profile.locationPreference,
      industries: profile.industries ?? null,
      jobs: jobs.map((j) => ({
        company: j.company,
        title: j.title,
        location: j.location,
        startedOn: j.startedOn,
        endedOn: j.endedOn,
        current: j.current,
        description: j.description,
        highlights: j.highlights ?? null,
      })),
      skills: skills.map((s) => ({
        name: s.name,
        category: s.category,
        proficiency: s.proficiency,
        notes: s.notes,
      })),
      credentials: credentials.map((c) => ({
        kind: c.kind,
        name: c.name,
        issuer: c.issuer,
        issuedOn: c.issuedOn,
        expiresOn: c.expiresOn,
        notes: c.notes,
      })),
    };

    const job = {
      company: app.company,
      title: app.title,
      location: app.location,
      workMode: app.workMode,
      jobDescription: app.jobDescription,
    };
    const { system, user: prompt, maxTokens } =
      kind === "cover_letter" ? buildCoverLetterPrompt(snapshot, job) : buildResumePrompt(snapshot, job);
    const result = await aiCompleteStrict(prompt, system, maxTokens);
    if (!result.ok) return { error: `AI generation failed: ${result.error}` };
    return {
      aiText: result.text,
      message:
        kind === "cover_letter"
          ? "Cover letter drafted — review it, then Create document."
          : "Tailored resume drafted — review it, then Create document.",
    };
  },
};
