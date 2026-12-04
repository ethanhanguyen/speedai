// Zod schemas for the Ground Truth Review. The published rubric (docs/scan-rubric.md)
// is generated from these types — one implementation, same shapes on the wire,
// in the scoring module, and in the published doc.
import { z } from "zod";

// ------------------------------------------------------------------ triage ----

export const INDUSTRIES = [
  "legal",
  "accounting",
  "insurance",
  "healthcare-admin",
  "property",
  "logistics",
  "other",
] as const;

/** Does the workflow's output bind a client, a court, a regulator, or money. */
export const CONSEQUENCE = ["advisory", "binding"] as const;

/** How much of the workflow's decision logic exists as written rules. */
export const RULES_STATE = ["none", "partial", "most"] as const;

/** Who may make the workflow's judgment calls. */
export const AUTHORITY = ["human-always", "human-exceptions", "rules-decide"] as const;

export const TriageInputSchema = z.object({
  industry: z.enum(INDUSTRIES),
  /** Weekly staff hours the team guesses the workflow consumes — triage granularity. */
  weeklyHours: z.number().positive().max(500),
  consequence: z.enum(CONSEQUENCE),
  rules: z.enum(RULES_STATE),
  authority: z.enum(AUTHORITY),
  /** One free-text line naming the workflow — carried into stage 2. */
  workflowName: z.string().min(1).max(120),
});
export type TriageInput = z.infer<typeof TriageInputSchema>;

// ---------------------------------------------------------------- diagnosis ---

/** How a wrong output gets caught — feeds the error-detection dimension. */
export const ERROR_DETECTION = ["never-caught", "caught-late", "caught-by-client", "caught-in-review"] as const;

/** Whether a wrong output can be undone, and at what cost. */
export const REVERSIBILITY = ["easily", "with-effort", "never"] as const;

/** What a wrong output costs — triage-level severity, from the client's answer. */
export const ERROR_COST = ["low", "moderate", "severe"] as const;

export const WorkflowDiagnosisSchema = z.object({
  name: z.string().min(1).max(120),
  /** What starts a case, in the client's words (structural data only — no documents). */
  trigger: z.string().min(1).max(500),
  /** Distinct steps a person performs, counted with the client. */
  steps: z.number().int().min(1).max(100),
  volumePerWeek: z.number().int().min(0).max(100_000),
  minutesPerCase: z.number().min(1).max(600),
  errorCost: z.enum(ERROR_COST),
  rulesWritable: z.enum(RULES_STATE),
  /** Where the workflow's inputs/outputs live (email, practice system, spreadsheets…). */
  systemOfRecord: z.string().min(1).max(200),
  errorDetection: z.enum(ERROR_DETECTION),
  reversibility: z.enum(REVERSIBILITY),
});
export type WorkflowDiagnosis = z.infer<typeof WorkflowDiagnosisSchema>;

export const DIAGNOSIS_WORKFLOW_LIMIT = 3;

export const ScanInputSchema = z.object({
  triage: TriageInputSchema,
  workflows: z.array(WorkflowDiagnosisSchema).min(1).max(DIAGNOSIS_WORKFLOW_LIMIT),
});
export type ScanInput = z.infer<typeof ScanInputSchema>;
