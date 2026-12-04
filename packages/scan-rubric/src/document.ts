// The Decision Document — the scan's only output artifact. Four sections, no
// projections: Hours & Risk Map (client-reported current state), Defensibility
// Score (stated derivation per dimension), What-stays-human register, and the
// go/no-go frame with its method and caps shown. Everything is derived
// deterministically from the answers; nothing is estimated that wasn't given.
import { defensibility, hoursRisk, triageVerdict, type DimensionScore, type WorkflowDefensibility } from "./scoring.ts";
import type { ScanInput } from "./schema.ts";
import { ANNUALIZATION_WEEKS, DEFENSIBILITY_AUTOMATE_MINIMUM, DEFENSIBILITY_PILOT_MINIMUM, MEASUREMENT_TAXONOMY } from "./taxonomy.ts";

export interface HoursRiskRow {
  readonly workflow: string;
  readonly volumePerWeek: number;
  readonly minutesPerCase: number;
  readonly hoursPerWeek: number;
  readonly annualHours: number;
  readonly errorCost: string;
  readonly riskTier: "automatable-now" | "partial" | "keep-human";
}

export interface HumanRegisterRow {
  readonly item: string;
  readonly why: string;
}

export interface GoNoGoRow {
  readonly workflow: string;
  readonly call: string;
  readonly gates: readonly string[];
}

export interface DecisionDocument {
  readonly method: string;
  readonly triage: ReturnType<typeof triageVerdict>;
  readonly hoursRiskMap: {
    readonly rows: readonly HoursRiskRow[];
    readonly totalHoursPerWeek: number;
    readonly annualizationWeeks: number;
  };
  readonly defensibility: {
    readonly perWorkflow: readonly WorkflowDefensibility[];
    readonly pilotMinimum: number;
    readonly automateMinimum: number;
  };
  readonly humanRegister: readonly HumanRegisterRow[];
  readonly goNoGo: {
    readonly rows: readonly GoNoGoRow[];
    readonly caps: readonly string[];
  };
  /** Only ever filled from real, sourced measurements (Phase E) — otherwise omitted. */
  readonly measuredResults?: readonly { readonly metric: string; readonly value: string; readonly source: string }[];
  readonly exclusions: readonly string[];
  readonly taxonomy: typeof MEASUREMENT_TAXONOMY;
}

const METHOD =
  "Built from your answers to a fixed question set — every number traces to an answer you gave, every score to a stated rule in the published rubric. No AI inference, no document upload, no projections.";

export function buildDecisionDocument(input: ScanInput): DecisionDocument {
  const triage = triageVerdict(input.triage);
  const rows: HoursRiskRow[] = input.workflows.map((workflow) => {
    const { hoursPerWeek, annualHours } = hoursRisk(workflow);
    const def = defensibility(workflow);
    return {
      workflow: workflow.name,
      volumePerWeek: workflow.volumePerWeek,
      minutesPerCase: workflow.minutesPerCase,
      hoursPerWeek,
      annualHours,
      errorCost: workflow.errorCost,
      riskTier: def.verdict === "automate-pilot" ? "automatable-now" : def.verdict === "pilot-with-gates" ? "partial" : "keep-human",
    };
  });
  const perWorkflow = input.workflows.map(defensibility);

  const humanRegister: HumanRegisterRow[] = input.workflows.flatMap((workflow) => {
    const rows: HumanRegisterRow[] = [];
    if (workflow.rulesWritable !== "most" || workflow.errorDetection === "never-caught") {
      rows.push({
        item: `${workflow.name} — judgment calls`,
        why: `rules state: ${workflow.rulesWritable}; wrong outputs are ${workflow.errorDetection} — a person stays on these until both improve`,
      });
    }
    return rows;
  });
  if (input.triage.authority !== "rules-decide") {
    humanRegister.push({
      item: "Final sign-off",
      why: `your triage answer says authority is "${input.triage.authority}" — the pilot keeps that sign-off human and logged, always`,
    });
  }
  humanRegister.push({
    item: "Exception handling",
    why: "cases that don't match the written rules route to a person, never to a guess",
  });

  const goNoGoRows: GoNoGoRow[] = perWorkflow.map((def) => ({
    workflow: def.workflow,
    call: def.verdict,
    gates: gatesFor(def.dimensions),
  }));

  return {
    method: METHOD,
    triage,
    hoursRiskMap: {
      rows,
      totalHoursPerWeek: Math.round(rows.reduce((sum, r) => sum + r.hoursPerWeek, 0) * 10) / 10,
      annualizationWeeks: ANNUALIZATION_WEEKS,
    },
    defensibility: { perWorkflow, pilotMinimum: DEFENSIBILITY_PILOT_MINIMUM, automateMinimum: DEFENSIBILITY_AUTOMATE_MINIMUM },
    humanRegister,
    goNoGo: {
      rows: goNoGoRows,
      caps: [
        `no pilot is recommended for a workflow scoring below ${String(DEFENSIBILITY_PILOT_MINIMUM)}/20 on defensibility — it stays human until the rules exist`,
        `an "automate now" call requires ${String(DEFENSIBILITY_AUTOMATE_MINIMUM)}/20 or higher: traceable rules, a review gate, detectable errors, containable blast radius`,
        "no number in this document is projected savings — hours are your own current-state figures, annualized over a stated 48 weeks",
      ],
    },
    exclusions: [
      "documents and files — the scan never asks for uploads, so nothing in this document has seen your client data",
      "workflows you did not list in stage 2",
      "software landscape beyond the system-of-record answers you gave",
    ],
    taxonomy: MEASUREMENT_TAXONOMY,
  };
}

/** Gates are named per workflow from the weakest dimensions — the fix list, not filler. */
function gatesFor(dimensions: readonly DimensionScore[]): string[] {
  const gates: string[] = [];
  for (const d of dimensions) {
    if (d.score <= 2) {
      gates.push(`${DIMENSION_GATE[d.dimension]} (scored ${String(d.score)}/4)`);
    }
  }
  if (gates.length === 0) {
    gates.push("human spot-check on a sampled share of outputs, logged");
  }
  return gates;
}

const DIMENSION_GATE: Record<DimensionScore["dimension"], string> = {
  traceability: "write the decision rules down and put outputs in one system of record",
  gateCoverage: "add a review gate before outputs leave the building",
  errorDetection: "define how a wrong output gets caught before the client finds it",
  containment: "bound the blast radius: cap what an automated step may change without a human",
  reversibility: "make outputs undoable — log enough to roll back",
};
