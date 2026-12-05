// Deterministic review findings — the content of the human review pass. Every
// finding is a stated rule over the answers (no inference, no model), each with
// a stable id so the owner's acknowledgment in the deliver flow names exactly
// what was checked. Findings never change a score: they tell the reviewer which
// answers to look at, and the correction path (a fresh prefilled scan) is the
// only dispute route.
import type { ScanInput } from "./schema.ts";
import { defensibility, hoursRisk } from "./scoring.ts";
import { GENERIC_SOR_VALUES, HOURS_PLAUSIBILITY_WEEKLY } from "./taxonomy.ts";

export type FindingSeverity = "confirm" | "question";

export interface ReviewFinding {
  /** Stable id — the acknowledgment contract refers to this, never to prose. */
  readonly id: string;
  readonly severity: FindingSeverity;
  readonly statement: string;
  /** The answers the finding is about — printed so the reviewer knows where to look. */
  readonly questionIds: readonly string[];
  /** The workflow the finding is about — undefined for cross-level findings. */
  readonly workflow?: string;
}

export function reviewFindings(input: ScanInput): readonly ReviewFinding[] {
  const findings: ReviewFinding[] = [];
  for (const workflow of input.workflows) {
    if (workflow.rulesWritable === "most" && workflow.errorDetection === "never-caught") {
      findings.push({
        id: "rules-most-errors-never-caught",
        severity: "confirm",
        statement: `${workflow.name}: rules are mostly written, yet wrong outputs are never caught — one of these two answers is likely off`,
        questionIds: ["rulesWritable", "errorDetection"],
        workflow: workflow.name,
      });
    }
    if (workflow.steps <= 5 && workflow.errorDetection === "never-caught") {
      findings.push({
        id: "few-steps-never-caught",
        severity: "confirm",
        statement: `${workflow.name}: a short workflow (${String(workflow.steps)} steps) with no error detection — small processes usually fail visibly`,
        questionIds: ["steps", "errorDetection"],
        workflow: workflow.name,
      });
    }
    const { hoursPerWeek } = hoursRisk(workflow);
    if (hoursPerWeek > HOURS_PLAUSIBILITY_WEEKLY) {
      findings.push({
        id: "hours-plausibility",
        severity: "question",
        statement: `${workflow.name}: the case count and minutes imply ${String(hoursPerWeek)} hours/week — above the plausibility line; worth re-checking both numbers`,
        questionIds: ["volumePerWeek", "minutesPerCase"],
        workflow: workflow.name,
      });
    }
    if (isGenericSystemOfRecord(workflow.systemOfRecord)) {
      findings.push({
        id: "sor-generic",
        severity: "question",
        statement: `${workflow.name}: the system of record ("${workflow.systemOfRecord}") names a medium, not a system — the traceability credit rests on soft ground`,
        questionIds: ["systemOfRecord"],
        workflow: workflow.name,
      });
    }
  }
  if (input.triage.authority === "human-always" && input.workflows.some((w) => defensibility(w).verdict === "automate-pilot")) {
    findings.push({
      id: "authority-mismatch",
      severity: "confirm",
      statement:
        "the triage says every judgment call needs a human, yet a workflow below scores itself automate-ready — the two levels disagree",
      questionIds: ["authority", "rulesWritable", "errorDetection", "reversibility"],
    });
  }
  return findings;
}

/** True when the answer names a medium rather than a system (stated list, substring match). */
export function isGenericSystemOfRecord(systemOfRecord: string): boolean {
  const normalized = systemOfRecord.trim().toLowerCase();
  if (normalized.length === 0) {
    return false;
  }
  return GENERIC_SOR_VALUES.some((generic) => normalized.includes(generic));
}
