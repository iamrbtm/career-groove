import { json } from "@sveltejs/kit";
import { pool } from "#lib/server/db";

/**
 * Health check with database identity.
 *
 * The "wrong database" failure mode is silent and expensive: two Postgres
 * instances can share a schema, the wrong one has zero rows, and every page
 * looks like the account is empty. This endpoint names the database it is
 * actually connected to and reports a few row counts so a misconfiguration is
 * obvious from a single curl.
 */
export async function GET() {
  const target = (() => {
    try {
      const url = new URL(process.env.DATABASE_URL ?? "");
      return {
        host: url.hostname,
        port: url.port || "5432",
        database: url.pathname.replace(/^\//, ""),
      };
    } catch {
      return { host: "unknown", port: "unknown", database: "unknown" };
    }
  })();

  try {
    const result = await pool.query<{
      users: string;
      applications: string;
      job_discoveries: string;
      skills: string;
    }>(
      `SELECT
         (SELECT count(*) FROM "user")          AS users,
         (SELECT count(*) FROM applications)     AS applications,
         (SELECT count(*) FROM job_discoveries) AS job_discoveries,
         (SELECT count(*) FROM skills)           AS skills`,
    );
    const counts = result.rows[0];
    return json({
      ok: true,
      app: "careergroove-v2",
      database: { ...target, users: Number(counts?.users ?? 0) },
      counts: {
        users: Number(counts?.users ?? 0),
        applications: Number(counts?.applications ?? 0),
        jobDiscoveries: Number(counts?.job_discoveries ?? 0),
        skills: Number(counts?.skills ?? 0),
      },
    });
  } catch (error) {
    return json(
      {
        ok: false,
        app: "careergroove-v2",
        database: target,
        error: error instanceof Error ? error.message : "Database query failed",
      },
      { status: 503 },
    );
  }
}
