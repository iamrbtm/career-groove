import { json, error } from "@sveltejs/kit";
import { searchOpportunities, SEARCH_LIMIT } from "#lib/server/opportunity-search";

export async function POST({ locals }: { locals: App.Locals }) {
  const user = locals.user;
  if (!user) error(401, "Sign in to search for opportunities.");
  try {
    const result = await searchOpportunities(user.id);
    return json({ ...result, limit: SEARCH_LIMIT });
  } catch (err) {
    console.error("Opportunity search failed", err);
    return json(
      { error: "The job boards would not answer. Try again in a minute." },
      { status: 502 },
    );
  }
}
