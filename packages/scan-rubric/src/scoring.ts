// Deterministic scoring — the rubric is code, testable like any code. No model,
// no chatbot: identical inputs always produce identical outputs (brand requirement).
// Every score's derivation is stated in prose so the output document can show
// its method, not just its number.
import type { TriageInput, WorkflowDiagnosis } from "./schema.ts";
import { ANNUALIZATION_WEEKS, DEFENSIBILITY_AUTOMATE_MINIMUM, DEFENSIBILITY_PILOT_MINIMUM } from "./taxonomy.ts";

export const DEFENSIBILITY_DIMENSIONS = ["traceability", "gateCoverage", "errorDetection", "containment", "reversibility"] as const;
export type DefensibilityDimension = (typeof DEFENSIBILITY_DIMENSIONS)[number];

export type ScoreLevel = 0 | 1 | 2 | 3 | 4;

export interface DimensionScore {
  readonly dimension: DefensibilityDimension;
  readonly score: ScoreLevel;
  /** Stated derivation — printed in the document so the method travels with the number. */
  readonly note: string;
}

export interface WorkflowDefensibility {
  readonly workflow: string;
  readonly dimensions: readonly DimensionScore[];
  /** Sum of the five dimensions, 0–20. */
  readonly total: number;
  readonly verdict: "automate-pilot" | "pilot-with-gates" | "keep-human";
}

export interface TriageVerdict {
  readonly verdict: "fit" | "partial" | "not-yet";
  readonly fitScore: number;
  readonly reasons: readonly string[];
}

const RULES_SCORE: Record<TriageInput["rules"], ScoreLevel> = { none: 0, partial: 2, most: 4 };
const RULES_SCORE_DIAG: Record<WorkflowDiagnosis["rulesWritable"], ScoreLevel> = { none: 0, partial: 2, most: 4 };
const DETECTION_SCORE: Record<WorkflowDiagnosis["errorDetection"], ScoreLevel> = {
  "never-caught": 0,
  "caught-late": 2,
  "caught-by-client": 1,
  "caught-in-review": 4,
};
const REVERSIBILITY_SCORE: Record<WorkflowDiagnosis["reversibility"], ScoreLevel> = { easily: 4, "with-effort": 2, never: 0 };
const ERROR_COST_WEIGHT: Record<WorkflowDiagnosis["errorCost"], ScoreLevel> = { low: 4, moderate: 2, severe: 0 };

/** Stage-1 triage: a fast, honest read — 0–100, dominated by rules and authority. */
export function triageVerdict(triage: TriageInput): TriageVerdict {
  const reasons: string[] = [];
  let score = 0;
  score += RULES_SCORE[triage.rules] * 5; // rules carry half the fit signal
  score += triage.authority === "rules-decide" ? 20 : triage.authority === "human-exceptions" ? 10 : 0;
  score += triage.consequence === "advisory" ? 15 : 5;
  score += triage.weeklyHours >= 20 ? 15 : triage.weeklyHours >= 5 ? 8 : 3;

  let verdict: TriageVerdict["verdict"] = "fit";
  if (triage.rules === "none" && triage.authority === "human-always" && triage.consequence === "binding") {
    verdict = "not-yet";
    reasons.push(
      "binding decisions, no written rules, and every call needs a human sign-off — automating this today would hide judgment, not record it",
    );
  } else if (score < 40) {
    verdict = "not-yet";
    reasons.push("the structural preconditions (written rules, bounded authority) are not in place yet");
  } else if (score < 65) {
    verdict = "partial";
    reasons.push("some of the workflow is rule-shaped; the scan will show which part");
  } else {
    reasons.push("written rules and bounded authority are in place — worth measuring properly");
  }
  return { verdict, fitScore: score, reasons };
}

/** Per-workflow Defensibility Score: five dimensions, 0–4 each, derivation stated. */
export function defensibility(workflow: WorkflowDiagnosis): WorkflowDefensibility {
  const hasSystem = workflow.systemOfRecord.trim().length > 0;
  const dimensions: DimensionScore[] = [
    {
      dimension: "traceability",
      score: hasSystem ? RULES_SCORE_DIAG[workflow.rulesWritable] : 0,
      note: hasSystem
        ? `rules state: ${workflow.rulesWritable}; system of record: ${workflow.systemOfRecord}`
        : "no system of record identified — outputs cannot be traced to a rule",
    },
    {
      dimension: "gateCoverage",
      // Authority lives in the triage; a workflow with many unreviewed steps scores lower.
      score: clamp((RULES_SCORE_DIAG[workflow.rulesWritable] + stepsGatePenalty(workflow.steps)) / 2),
      note: `${workflow.steps} steps; gates exist where a review catches an output before it binds`,
    },
    { dimension: "errorDetection", score: DETECTION_SCORE[workflow.errorDetection], note: `wrong outputs are: ${workflow.errorDetection}` },
    {
      dimension: "containment",
      // A severe error cost with poor reversibility cannot be contained.
      score: clamp(Math.min(ERROR_COST_WEIGHT[workflow.errorCost], REVERSIBILITY_SCORE[workflow.reversibility])),
      note: `error cost: ${workflow.errorCost}; undo: ${workflow.reversibility}`,
    },
    { dimension: "reversibility", score: REVERSIBILITY_SCORE[workflow.reversibility], note: `a wrong output is undone: ${workflow.reversibility}` },
  ];
  const total = dimensions.reduce((sum, d) => sum + d.score, 0);
  return {
    workflow: workflow.name,
    dimensions,
    total,
    verdict: total >= DEFENSIBILITY_AUTOMATE_MINIMUM ? "automate-pilot" : total >= DEFENSIBILITY_PILOT_MINIMUM ? "pilot-with-gates" : "keep-human",
  };
}

/** Current-state hours — the client's own numbers, stated as client-reported. */
export function hoursRisk(workflow: WorkflowDiagnosis): { hoursPerWeek: number; annualHours: number } {
  const hoursPerWeek = (workflow.volumePerWeek * workflow.minutesPerCase) / 60;
  return { hoursPerWeek: round1(hoursPerWeek), annualHours: round1(hoursPerWeek * ANNUALIZATION_WEEKS) };
}

function stepsGatePenalty(steps: number): ScoreLevel {
  if (steps <= 5) return 4;
  if (steps <= 10) return 3;
  if (steps <= 20) return 2;
  return 1;
}

function clamp(value: number): ScoreLevel {
  return Math.max(0, Math.min(4, Math.round(value))) as ScoreLevel;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}
