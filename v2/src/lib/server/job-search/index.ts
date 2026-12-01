/**
 * Barrel export for the entire job-search module.
 *
 * Re-exports contracts (types + Zod schemas + validation helpers), errors,
 * config, logger, and providers. Consumers import from a single path:
 *   import { SimulatedJobSearchProvider, canTransition } from "#lib/server/job-search";
 */

export * from "./contracts";
export * from "./errors";
export * from "./config";
export * from "./logger";
export * from "./providers";