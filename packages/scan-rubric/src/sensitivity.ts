// Sensitivity analysis over the rubric's full input space — exhaustive, not
// sampled. The rubric is deterministic code, so "which single answer flips a
// verdict" is a computable fact, and computing it is what makes the stated
// weights falsifiable in structure before any outcome data exists.
//
// Stated exclusion (a decision, not an oversight): volumePerWeek and
// minutesPerCase are absent from the workflow enumeration — they feed only the
// Hours & Risk Map display, never a verdict.
import { defensibility, triageVerdict } from "./scoring.ts";
import type { TriageInput, WorkflowDiagnosis } from "./schema.ts";
import { RUBRIC_VERSION } from "./taxonomy.ts";

export interface VerdictTransition {
  readonly from: string;
  readonly to: string;
  readonly count: number;
}

export interface FieldFlip {
  /** The answer that changed. */
  readonly field: string;
  readonly from: string;
  readonly to: string;
  /** Base combinations carrying `from`, and how many of them changed verdict. */
  readonly baseCombos: number;
  readonly flippedCombos: number;
  readonly transitions: readonly VerdictTransition[];
}

export interface SensitivityReport {
  readonly rubricVersion: string;
  readonly triage: { readonly combos: number; readonly flips: readonly FieldFlip[] };
  readonly workflow: { readonly combos: number; readonly flips: readonly FieldFlip[] };
  /** Stated structural facts the enumeration proves — published with the doc. */
  readonly notes: readonly string[];
}

interface FieldSpec {
  readonly field: string;
  readonly values: readonly string[];
}

const TRIAGE_FIELDS: readonly FieldSpec[] = [
  { field: "rules", values: ["none", "partial", "most"] },
  { field: "authority", values: ["human-always", "human-exceptions", "rules-decide"] },
  { field: "consequence", values: ["advisory", "binding"] },
  // The verdict consumes only the band, so bands are the enumeration unit.
  { field: "weeklyHoursBand", values: ["below-5", "5-19", "20+"] },
];

const HOURS_REP: Record<string, number> = { "below-5": 1, "5-19": 8, "20+": 25 };
const STEPS_REP: Record<string, number> = { "1-5": 3, "6-10": 8, "11-20": 15, ">20": 25 };

const WORKFLOW_FIELDS: readonly FieldSpec[] = [
  { field: "rulesWritable", values: ["none", "partial", "most"] },
  { field: "errorDetection", values: ["never-caught", "caught-late", "caught-by-client", "caught-in-review"] },
  { field: "errorCost", values: ["low", "moderate", "severe"] },
  { field: "reversibility", values: ["easily", "with-effort", "never"] },
  { field: "stepsBand", values: ["1-5", "6-10", "11-20", ">20"] },
  { field: "hasSystemOfRecord", values: ["yes", "no"] },
];

export function runSensitivity(): SensitivityReport {
  return {
    rubricVersion: RUBRIC_VERSION,
    triage: analyzeTriage(),
    workflow: analyzeWorkflows(),
    notes: structuralNotes(),
  };
}

function analyzeTriage(): SensitivityReport["triage"] {
  const bases: TriageInput[] = [];
  for (const rules of TRIAGE_FIELDS[0]?.values ?? []) {
    for (const authority of TRIAGE_FIELDS[1]?.values ?? []) {
      for (const consequence of TRIAGE_FIELDS[2]?.values ?? []) {
        for (const band of TRIAGE_FIELDS[3]?.values ?? []) {
          bases.push(baseTriage(rules, authority, consequence, HOURS_REP[band] ?? 1));
        }
      }
    }
  }
  return { combos: bases.length, flips: flipsOver(bases, TRIAGE_FIELDS, (base, field, value) => triageVerdict(applyTriage(base, field, value)).verdict, (base) => triageVerdict(base).verdict) };
}

function analyzeWorkflows(): SensitivityReport["workflow"] {
  const bases: WorkflowDiagnosis[] = [];
  for (const rulesWritable of WORKFLOW_FIELDS[0]?.values ?? []) {
    for (const errorDetection of WORKFLOW_FIELDS[1]?.values ?? []) {
      for (const errorCost of WORKFLOW_FIELDS[2]?.values ?? []) {
        for (const reversibility of WORKFLOW_FIELDS[3]?.values ?? []) {
          for (const stepsBand of WORKFLOW_FIELDS[4]?.values ?? []) {
            for (const hasSystem of WORKFLOW_FIELDS[5]?.values ?? []) {
              bases.push(baseWorkflow(rulesWritable, errorDetection, errorCost, reversibility, STEPS_REP[stepsBand] ?? 3, hasSystem === "yes"));
            }
          }
        }
      }
    }
  }
  return {
    combos: bases.length,
    flips: flipsOver(bases, WORKFLOW_FIELDS, (base, field, value) => defensibility(applyWorkflow(base, field, value)).verdict, (base) => defensibility(base).verdict),
  };
}

function flipsOver<T extends TriageInput | WorkflowDiagnosis>(
  bases: readonly T[],
  fields: readonly FieldSpec[],
  verdictWith: (base: T, field: string, value: string) => string,
  verdictOf: (base: T) => string,
): FieldFlip[] {
  const flips: FieldFlip[] = [];
  for (const spec of fields) {
    for (const from of spec.values) {
      for (const to of spec.values) {
        if (from === to) {
          continue;
        }
        const transitions = new Map<string, number>();
        let baseCombos = 0;
        let flipped = 0;
        for (const base of bases) {
          if (valueOf(base, spec.field) !== from) {
            continue;
          }
          baseCombos += 1;
          const before = verdictOf(base);
          const after = verdictWith(base, spec.field, to);
          if (before !== after) {
            flipped += 1;
            const key = `${before} → ${after}`;
            transitions.set(key, (transitions.get(key) ?? 0) + 1);
          }
        }
        if (flipped > 0) {
          flips.push({
            field: spec.field,
            from,
            to,
            baseCombos,
            flippedCombos: flipped,
            transitions: [...transitions.entries()].map(([transition, count]) => {
              const [fromV, toV] = transition.split(" → ");
              return { from: fromV ?? "", to: toV ?? "", count };
            }),
          });
        }
      }
    }
  }
  return flips;
}

// Value extraction is by field name over a typed record — the sensitivity
// analysis is the one place reflection over the rubric's own fields is honest.
// The casts bound that reflection to this function; every case names a real field.
function valueOf(base: TriageInput | WorkflowDiagnosis, field: string): string {
  const triage = base as TriageInput;
  const workflow = base as WorkflowDiagnosis;
  switch (field) {
    case "rules": return triage.rules;
    case "authority": return triage.authority;
    case "consequence": return triage.consequence;
    case "rulesWritable": return workflow.rulesWritable;
    case "errorDetection": return workflow.errorDetection;
    case "errorCost": return workflow.errorCost;
    case "reversibility": return workflow.reversibility;
    case "weeklyHoursBand": return weeklyBand(triage.weeklyHours);
    case "stepsBand": return stepsBand(workflow.steps);
    case "hasSystemOfRecord": return workflow.systemOfRecord.trim().length > 0 ? "yes" : "no";
    default: return "";
  }
}

function weeklyBand(hours: number): string {
  if (hours >= 20) return "20+";
  if (hours >= 5) return "5-19";
  return "below-5";
}

function stepsBand(steps: number): string {
  if (steps <= 5) return "1-5";
  if (steps <= 10) return "6-10";
  if (steps <= 20) return "11-20";
  return ">20";
}

function applyTriage(base: TriageInput, field: string, value: string): TriageInput {
  switch (field) {
    case "rules": return { ...base, rules: value as TriageInput["rules"] };
    case "authority": return { ...base, authority: value as TriageInput["authority"] };
    case "consequence": return { ...base, consequence: value as TriageInput["consequence"] };
    case "weeklyHoursBand": return { ...base, weeklyHours: HOURS_REP[value] ?? base.weeklyHours };
    default: return base;
  }
}

function applyWorkflow(base: WorkflowDiagnosis, field: string, value: string): WorkflowDiagnosis {
  switch (field) {
    case "rulesWritable": return { ...base, rulesWritable: value as WorkflowDiagnosis["rulesWritable"] };
    case "errorDetection": return { ...base, errorDetection: value as WorkflowDiagnosis["errorDetection"] };
    case "errorCost": return { ...base, errorCost: value as WorkflowDiagnosis["errorCost"] };
    case "reversibility": return { ...base, reversibility: value as WorkflowDiagnosis["reversibility"] };
    case "stepsBand": return { ...base, steps: STEPS_REP[value] ?? base.steps };
    case "hasSystemOfRecord": return { ...base, systemOfRecord: value === "yes" ? "a named system" : "" };
    default: return base;
  }
}

function baseTriage(rules: string, authority: string, consequence: string, weeklyHours: number): TriageInput {
  return {
    industry: "other",
    workflowName: "enumerated",
    weeklyHours,
    consequence: consequence as TriageInput["consequence"],
    rules: rules as TriageInput["rules"],
    authority: authority as TriageInput["authority"],
  };
}

function baseWorkflow(rulesWritable: string, errorDetection: string, errorCost: string, reversibility: string, steps: number, hasSystem: boolean): WorkflowDiagnosis {
  return {
    name: "enumerated",
    trigger: "enumerated trigger",
    steps,
    volumePerWeek: 10,
    minutesPerCase: 30,
    errorCost: errorCost as WorkflowDiagnosis["errorCost"],
    rulesWritable: rulesWritable as WorkflowDiagnosis["rulesWritable"],
    systemOfRecord: hasSystem ? "a named system" : "",
    errorDetection: errorDetection as WorkflowDiagnosis["errorDetection"],
    reversibility: reversibility as WorkflowDiagnosis["reversibility"],
  };
}

/** Structural facts the enumeration proves — each becomes a line in the published doc. */
function structuralNotes(): string[] {
  const notes: string[] = [];
  // Reversibility "never" zeroes containment AND reversibility: 8 of 20 docked
  // before the other three dimensions score. automate-pilot (≥16) is
  // unreachable by construction — stated as intentional: an output that cannot
  // be undone cannot carry an automate-now call.
  let neverAutomate = 0;
  let neverPilot = 0;
  let neverKeep = 0;
  for (const rulesWritable of WORKFLOW_FIELDS[0]?.values ?? []) {
    for (const errorDetection of WORKFLOW_FIELDS[1]?.values ?? []) {
      for (const errorCost of WORKFLOW_FIELDS[2]?.values ?? []) {
        for (const stepsBand of Object.keys(STEPS_REP)) {
          for (const hasSystem of ["yes", "no"]) {
            const verdict = defensibility(
              baseWorkflow(rulesWritable, errorDetection, errorCost, "never", STEPS_REP[stepsBand] ?? 3, hasSystem === "yes"),
            ).verdict;
            if (verdict === "automate-pilot") neverAutomate += 1;
            else if (verdict === "pilot-with-gates") neverPilot += 1;
            else neverKeep += 1;
          }
        }
      }
    }
  }
  notes.push(
    `reversibility "never" docks 8/20 by construction (containment 0 + reversibility 0) — automate-pilot is unreachable: ${String(neverAutomate)} of the ${String(neverAutomate + neverPilot + neverKeep)} never-combos reach it (proof by enumeration). Intentional double weight: an output that cannot be undone cannot carry an automate-now call.`,
  );
  notes.push(
    "rulesWritable feeds two dimensions (traceability and gate coverage) — 8 of the 20 points answer one question; stated so the weight is visible, not hidden.",
  );
  notes.push(
    "volumePerWeek and minutesPerCase are excluded from this analysis: they feed the Hours & Risk Map (a display of the client's own figures), never a verdict.",
  );
  return notes;
}
