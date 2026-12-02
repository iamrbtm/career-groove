import { validateEnvVars } from "../src/lib/server/job-search/deployment";

const { valid, missing, errors } = validateEnvVars();

console.log(JSON.stringify({ valid, missing, errors }, null, 2));
process.exit(valid ? 0 : 1);
