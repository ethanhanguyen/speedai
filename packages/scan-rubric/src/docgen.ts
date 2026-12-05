// Doc generation — the published documents are build artifacts of this source.
// Pure string builders (no fs) so both the generator script and the drift tests
// consume the same code: the tests prove docs/ matches the code; the script
// regenerates docs/ when the code changes on purpose.
import { DIAGNOSIS_QUESTIONS, TRIAGE_QUESTIONS } from "./questions.ts";
import { DEFENSIBILITY_DIMENSIONS, DETECTION_SCORE, ERROR_COST_WEIGHT, REVERSIBILITY_SCORE, RULES_STATE_SCORE } from "./scoring.ts";
import {
  ANNUALIZATION_WEEKS,
  DEFENSIBILITY_AUTOMATE_MINIMUM,
  DEFENSIBILITY_PILOT_MINIMUM,
  GATE_FLAG_MAX,
  HOURS_PLAUSIBILITY_WEEKLY,
  MEASUREMENT_TAXONOMY,
  RUBRIC_VERSION,
  STEPS_GATE_BANDS,
  STEPS_GATE_FLOOR,
  TRIAGE_FIT_MIN,
  TRIAGE_HOURS_BANDS,
  TRIAGE_HOURS_FLOOR,
  TRIAGE_PARTIAL_MIN,
  TRIAGE_WEIGHTS,
} from "./taxonomy.ts";
import type { QuestionDef } from "./questions.ts";
import type { FieldFlip, SensitivityReport } from "./sensitivity.ts";

export interface RubricDocBlocks {
  readonly version: string;
  readonly stage1Questions: string;
  readonly triageScoring: string;
  readonly stage2Questions: string;
  readonly defensibility: string;
  readonly taxonomy: string;
}

export function buildRubricDocBlocks(): RubricDocBlocks {
  return {
    version: `> Rubric version: ${RUBRIC_VERSION} · the generated sections below are build artifacts of [packages/scan-rubric](../packages/scan-rubric) — if this page and the code disagree, the page is stale; regenerate with \`pnpm gen:rubric-docs\`.`,
    stage1Questions: questionTable(TRIAGE_QUESTIONS),
    triageScoring: triageScoringBlock(),
    stage2Questions: questionTable(DIAGNOSIS_QUESTIONS),
    defensibility: defensibilityBlock(),
    taxonomy: taxonomyBlock(),
  };
}

function questionTable(questions: readonly QuestionDef[]): string {
  const rows = questions.map((q) => {
    const kind = q.kind === "single-choice" ? (q.options ?? []).map((o) => o.value).join(" · ") : q.kind === "number" ? numberRange(q) : textRange(q);
    return `| ${q.id} | ${kind} |`;
  });
  return ["| Question | Answers |", "|---|---|", ...rows].join("\n");
}

function numberRange(q: QuestionDef): string {
  return q.min !== undefined && q.max !== undefined ? `integer ${String(q.min)}–${String(q.max)}` : "number";
}

function textRange(q: QuestionDef): string {
  return q.maxLength !== undefined ? `free text (≤ ${String(q.maxLength)} chars)` : "free text";
}

function triageScoringBlock(): string {
  const lines = [
    `**Fit score (0–100).** Written rules carry half the signal (${points(TRIAGE_WEIGHTS.rulesPoints)} points), ` +
      `authority adds ${points(TRIAGE_WEIGHTS.authorityPoints)}, consequence adds ${points(TRIAGE_WEIGHTS.consequencePoints)}, ` +
      `weekly hours add ${TRIAGE_HOURS_BANDS.map((b) => `${String(b.points)} (≥ ${String(b.minHours)})`).join(" / ")} / ${String(TRIAGE_HOURS_FLOOR)} (else).`,
    "",
    "**Verdicts.**",
    `- \`not-yet\` — binding decisions + no written rules + human-always authority, or fit score < ${String(TRIAGE_PARTIAL_MIN)}.`,
    `- \`partial\` — fit score ${String(TRIAGE_PARTIAL_MIN)}–${String(TRIAGE_FIT_MIN - 1)}.`,
    `- \`fit\` — fit score ≥ ${String(TRIAGE_FIT_MIN)}.`,
  ];
  return lines.join("\n");
}

function points(record: Record<string, number>): string {
  return Object.entries(record)
    .map(([key, value]) => `${key}=${String(value)}`)
    .join(", ");
}

function defensibilityBlock(): string {
  const derivations: Record<string, string> = {
    traceability: `written rules ${scale(RULES_STATE_SCORE)}, ×0 if no system of record`,
    gateCoverage: `average of rules state (${scale(RULES_STATE_SCORE)}) and steps (${STEPS_GATE_BANDS.map((b) => `≤${String(b.maxSteps)}=${String(b.score)}`).join(" · ")}, else ${String(STEPS_GATE_FLOOR)})`,
    errorDetection: scale(DETECTION_SCORE),
    containment: `min(error cost ${scale(ERROR_COST_WEIGHT)}, reversibility ${scale(REVERSIBILITY_SCORE)})`,
    reversibility: scale(REVERSIBILITY_SCORE),
  };
  const rows = DEFENSIBILITY_DIMENSIONS.map((dimension) => `| ${dimension} | ${derivations[dimension] ?? ""} |`);
  const caps = [
    "**Caps, stated:**",
    `- \`automate-pilot\` needs ≥ ${String(DEFENSIBILITY_AUTOMATE_MINIMUM)}/20. \`pilot-with-gates\` is ${String(DEFENSIBILITY_PILOT_MINIMUM)}–${String(DEFENSIBILITY_AUTOMATE_MINIMUM - 1)}.`,
    `Below ${String(DEFENSIBILITY_PILOT_MINIMUM)} → \`keep-human\`; no pilot is recommended until the rules exist.`,
    `A go/no-go gate is named for every dimension scoring ≤ ${String(GATE_FLAG_MAX)}/4.`,
    `Review finding: a workflow implying more than ${String(HOURS_PLAUSIBILITY_WEEKLY)} h/week of client-reported work is flagged to the reviewer, never silently corrected.`,
  ];
  return ["| Dimension | Derivation |", "|---|---|", ...rows, "", ...caps].join("\n");
}

function scale(record: Record<string, number>): string {
  return Object.entries(record)
    .map(([key, value]) => `${key}=${String(value)}`)
    .join(" · ");
}

function taxonomyBlock(): string {
  const rows = MEASUREMENT_TAXONOMY.map((metric) => `| \`${metric.id}\` | ${metric.unit} | ${metric.collection} |`);
  return [
    `| Metric | Unit | Collection |`,
    `|---|---|---|`,
    ...rows,
    "",
    `Annualized figures use a stated ${String(ANNUALIZATION_WEEKS)}-week year.`,
  ].join("\n");
}

/** The full sensitivity doc — generated end to end; prose lives only in the notes. */
export function buildSensitivityDoc(report: SensitivityReport): string {
  const lines: string[] = [
    `# Rubric sensitivity — generated (rubric ${report.rubricVersion})`,
    "",
    "Exhaustive enumeration of every verdict-relevant answer combination. This document is a build artifact of",
    "[packages/scan-rubric/src/sensitivity.ts](../packages/scan-rubric/src/sensitivity.ts) — regenerate with `pnpm gen:rubric-docs`; a drift test keeps it true.",
    "",
    "## What is enumerated",
    "",
    `- Triage: rules × authority × consequence × hours-band = ${String(report.triage.combos)} combinations.`,
    "- Workflow: rulesWritable × errorDetection × errorCost × reversibility × steps-band × has-system-of-record = " +
      `${String(report.workflow.combos)} combinations.`,
    "",
    "## Single-answer flips — triage",
    "",
    "| Change | Base combos | Flipped | Transitions |",
    "|---|---|---|---|",
    ...flipRows(report.triage.flips),
    "",
    "## Single-answer flips — workflow",
    "",
    "| Change | Base combos | Flipped | Transitions |",
    "|---|---|---|---|",
    ...flipRows(report.workflow.flips),
    "",
    "## Stated structural facts",
    "",
    ...report.notes.map((note) => `- ${note}`),
    "",
  ];
  return lines.join("\n");
}

function flipRows(flips: readonly FieldFlip[]): string[] {
  return flips.map((flip) => {
    const transitions = flip.transitions.map((t) => `${t.from} → ${t.to} (${String(t.count)})`).join(", ");
    return `| ${flip.field}: ${flip.from} → ${flip.to} | ${String(flip.baseCombos)} | ${String(flip.flippedCombos)} | ${transitions} |`;
  });
}
