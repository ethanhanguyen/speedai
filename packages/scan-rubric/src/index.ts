export {
  AUTHORITY,
  CONSEQUENCE,
  DIAGNOSIS_WORKFLOW_LIMIT,
  ERROR_COST,
  ERROR_DETECTION,
  INDUSTRIES,
  REVERSIBILITY,
  RULES_STATE,
  ScanInputSchema,
  TriageInputSchema,
  WorkflowDiagnosisSchema,
} from "./schema.ts";
export type { ScanInput, TriageInput, WorkflowDiagnosis } from "./schema.ts";
export { DIAGNOSIS_QUESTIONS, TRIAGE_QUESTIONS } from "./questions.ts";
export type { QuestionDef, QuestionOption } from "./questions.ts";
export {
  DEFENSIBILITY_DIMENSIONS,
  defensibility,
  hoursRisk,
  triageVerdict,
} from "./scoring.ts";
export type { DefensibilityDimension, DimensionScore, ScoreLevel, TriageVerdict, WorkflowDefensibility } from "./scoring.ts";
export { buildDecisionDocument } from "./document.ts";
export type { DecisionDocument, GoNoGoRow, HoursRiskRow, HumanRegisterRow } from "./document.ts";
export {
  ANNUALIZATION_WEEKS,
  DEFENSIBILITY_AUTOMATE_MINIMUM,
  DEFENSIBILITY_PILOT_MINIMUM,
  MEASUREMENT_TAXONOMY,
} from "./taxonomy.ts";
export type { TaxonomyMetric } from "./taxonomy.ts";
