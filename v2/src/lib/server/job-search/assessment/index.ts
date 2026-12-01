/**
 * Assessment barrel export (Epic 12).
 *
 * Re-exports the evaluator and type references so consumers can invoke
 * qualification assessment against candidate profiles.
 */

export { evaluateQualificationAssessment } from "./evaluator";
export type { QualificationAssessment } from "../contracts/assessment";
