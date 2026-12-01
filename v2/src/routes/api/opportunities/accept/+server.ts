import { json, error } from "@sveltejs/kit";
import { acceptOpportunities, SEARCH_LIMIT } from "#lib/server/opportunity-search";

export async function POST({ request, locals }: { request: Request; locals: App.Locals }) {
  const user = locals.user;
  if (!user) error(401, "Sign in to add opportunities.");

  let ids: unknown;
  try {
    const body = (await request.json()) as { ids?: unknown };
    ids = body.ids;
  } catch {
    return json({ error: "Could not read that request." }, { status: 400 });
  }

  if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string") || ids.length === 0) {
    return json({ error: "Select at least one opportunity." }, { status: 400 });
  }
  if (ids.length > SEARCH_LIMIT) {
    return json(
      { error: `Select up to ${SEARCH_LIMIT} opportunities at a time.` },
      { status: 400 },
    );
  }

  try {
    const result = await acceptOpportunities(user.id, ids as string[]);
    return json(result);
  } catch (err) {
    console.error("Opportunity accept failed", err);
    return json({ error: "Could not add those roles right now." }, { status: 500 });
  }
}
