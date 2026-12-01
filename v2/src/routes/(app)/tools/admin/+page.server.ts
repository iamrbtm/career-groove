import { redirect } from "@sveltejs/kit";
import { knownKeys, listSettings, setSetting, getSetting } from "#lib/server/settings";
import { testConnection, testConnectionWith, defaultBaseURL, fetchModels } from "#lib/server/ai";
import { sendEmail } from "#lib/server/email";

export async function load({ locals }: { locals: App.Locals }) {
  const user = locals.user!;
  if (!user.isAdmin) redirect(303, "/home");
  const settings = await listSettings();
  const storedApiKey = await getSetting("ai.apiKey");
  return {
    // Only expose the masked value to the client — raw secrets never ship
    // to the browser (they were previously embedded in the page data).
    settings: settings.map(({ key, masked }) => ({ key, masked })),
    keys: knownKeys(),
    // A saved key containing the mask character means an earlier version of
    // the page persisted the masked placeholder as the actual key.
    apiKeyCorrupt: !!storedApiKey && /•/.test(storedApiKey),
  };
}

function value(form: FormData, key: string) {
  return String(form.get(key) ?? "").trim();
}

/** Secret settings are only prefilled on the client as a masked placeholder
 *  (e.g. "abc••••34"). A blank or masked submission means "unchanged" and
 *  must resolve to the stored value instead of being saved as-is. */
const SECRET_KEYS = new Set(["ai.apiKey", "smtp.password"]);

function isMasked(value: string) {
  return /•/.test(value);
}

async function resolveSecret(key: string, submitted: string) {
  if (submitted && !isMasked(submitted)) return submitted;
  return (await getSetting(key)) ?? "";
}

export const actions = {
  save: async ({ request, locals }: { request: Request; locals: App.Locals }) => {
    if (!locals.user?.isAdmin) redirect(303, "/home");
    const form = await request.formData();
    const provider = value(form, "ai.provider");
    const baseURL = value(form, "ai.baseURL");
    if (provider && !baseURL) {
      await setSetting("ai.baseURL", defaultBaseURL(provider as any) || null);
    }
    for (const key of knownKeys()) {
      if (SECRET_KEYS.has(key)) {
        const submitted = value(form, key);
        if (submitted && !isMasked(submitted)) await setSetting(key, submitted);
        continue; // blank or masked submission keeps the stored secret
      }
      await setSetting(key, value(form, key) || null);
    }
    redirect(303, "/tools/admin?saved=1");
  },

  testAi: async ({ request, locals }: { request: Request; locals: App.Locals }) => {
    if (!locals.user?.isAdmin) redirect(303, "/home");
    const form = await request.formData();
    const provider = value(form, "ai.provider");
    const model = value(form, "ai.model");
    const apiKey = await resolveSecret("ai.apiKey", value(form, "ai.apiKey"));
    let baseURL = value(form, "ai.baseURL");
    if (!baseURL) baseURL = defaultBaseURL(provider as any);
    const result = await testConnectionWith(provider, model, apiKey, baseURL);
    return { aiTest: result };
  },

  fetchModels: async ({ request, locals }: { request: Request; locals: App.Locals }) => {
    if (!locals.user?.isAdmin) redirect(303, "/home");
    const form = await request.formData();
    const provider = value(form, "ai.provider");
    const apiKey = await resolveSecret("ai.apiKey", value(form, "ai.apiKey"));
    let baseURL = value(form, "ai.baseURL");
    if (!baseURL) baseURL = defaultBaseURL(provider as any);
    try {
      const models = await fetchModels(provider, apiKey, baseURL);
      if (models.length === 0) {
        return { error: "No models returned. Check your API key and base URL." };
      }
      return { models };
    } catch (error) {
      return { error: error instanceof Error ? error.message : "Failed to fetch models." };
    }
  },

  testSmtp: async ({ request, locals }: { request: Request; locals: App.Locals }) => {
    if (!locals.user?.isAdmin) redirect(303, "/home");
    const form = await request.formData();
    const to = value(form, "testEmail");
    if (!to) return { smtpTest: { ok: false, error: "Enter a test email address." } };
    const result = await sendEmail({
      userId: locals.user!.id,
      toEmail: to,
      subject: "CareerGroove test email",
      body: "This is a test email from CareerGroove v2.",
    });
    return { smtpTest: result };
  },
};