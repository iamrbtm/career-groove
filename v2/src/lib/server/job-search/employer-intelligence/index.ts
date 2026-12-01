/**
 * Employer intelligence barrel export (Epic 9).
 *
 * Re-exports board detection, validation, and the in-process employer
 * registry so the rest of the job-search pipeline can consume it.
 */

export type { BoardType, BoardDetection, BoardValidationResult } from "./board-detector";
export type { EmployerRegistryEntry, EmployerIntelligence } from "./board-detector";
export { createEmployerIntelligence } from "./board-detector";