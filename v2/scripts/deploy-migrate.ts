import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { validateEnvVars } from "../src/lib/server/job-search/deployment";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}

const pool = new Pool({ connectionString, max: 1 });
const sql = readFileSync(new URL("../db/schema.sql", import.meta.url), "utf8");
await pool.query(sql);
await pool.end();
const env = validateEnvVars();
console.log(JSON.stringify(env));
process.exit(env.valid ? 0 : 1);
