// Scoring is deterministic and must stay that way — these tests pin the
// derivations and the boundary conditions the published rubric claims.
import { describe, expect, it } from "vitest";
import { defensibility, hoursRisk, triageVerdict, type DimensionScore } from "./scoring.ts";
import type { TriageInput, WorkflowDiagnosis } from "./schema.ts";

const triage: TriageInput = {
  industry: "legal",
  weeklyHours: 25,
  consequence: "binding",
  rules: "most",
  authority: "human-exceptions",
  workflowName: "intake",
};

const workflow: WorkflowDiagnosis = {
  name: "intake",
  trigger: "new client email",
  steps: 6,
  volumePerWeek: 40,
  minutesPerCase: 25,
  errorCost: "moderate",
  rulesWritable: "most",
  systemOfRecord: "practice management system",
  errorDetection: "caught-in-review",
  reversibility: "easily",
};

describe("triageVerdict", () => {
  it("is deterministic", () => {
    expect(triageVerdict(triage)).toEqual(triageVerdict({ ...triage }));
  });

  it("rewards written rules and bounded authority", () => {
    const good = triageVerdict({ ...triage, rules: "most", authority: "rules-decide", consequence: "advisory" });
    const bad = triageVerdict({ ...triage, rules: "none", authority: "human-always", consequence: "binding" });
    expect(good.fitScore).toBeGreaterThan(bad.fitScore);
  });

  it("says not-yet when binding + no rules + human-always — the honest path", () => {
    const verdict = triageVerdict({ ...triage, rules: "none", authority: "human-always", consequence: "binding" });
    expect(verdict.verdict).toBe("not-yet");
    expect(verdict.reasons[0]).toContain("binding decisions");
  });
});

describe("defensibility", () => {
  it("scores every dimension 0–4 and totals to the sum", () => {
    const result = defensibility(workflow);
    expect(result.total).toBe(result.dimensions.reduce((sum, d) => sum + d.score, 0));
    for (const d of result.dimensions as readonly DimensionScore[]) {
      expect(d.score).toBeGreaterThanOrEqual(0);
      expect(d.score).toBeLessThanOrEqual(4);
      expect(d.note.length).toBeGreaterThan(0);
    }
  });

  it("is deterministic", () => {
    expect(defensibility(workflow)).toEqual(defensibility({ ...workflow }));
  });

  it("penalizes untraceable workflows", () => {
    const traced = defensibility(workflow);
    const untraced = defensibility({ ...workflow, systemOfRecord: "", rulesWritable: "none" });
    const dim = (r: ReturnType<typeof defensibility>, name: string): number =>
      r.dimensions.find((d) => d.dimension === name)?.score ?? -1;
    expect(dim(untraced, "traceability")).toBeLessThan(dim(traced, "traceability"));
  });

  it("containment is bounded by the weaker of error cost and reversibility", () => {
    const severe = defensibility({ ...workflow, errorCost: "severe", reversibility: "never" });
    const containment = severe.dimensions.find((d) => d.dimension === "containment");
    expect(containment?.score).toBe(0);
  });

  it("maps totals to verdicts through the stated caps", () => {
    const best = defensibility({
      ...workflow,
      errorCost: "low",
      errorDetection: "caught-in-review",
      reversibility: "easily",
      rulesWritable: "most",
      steps: 4,
    });
    expect(best.total).toBeGreaterThanOrEqual(16);
    expect(best.verdict).toBe("automate-pilot");
    const worst = defensibility({ ...workflow, errorDetection: "never-caught", reversibility: "never", rulesWritable: "none" });
    expect(worst.verdict).toBe("keep-human");
  });

  it("never-reversibility cannot reach automate-pilot — the stated double weight", () => {
    const stuck = defensibility({
      ...workflow,
      errorCost: "low",
      errorDetection: "caught-in-review",
      rulesWritable: "most",
      steps: 4,
      reversibility: "never",
    });
    expect(stuck.total).toBeLessThanOrEqual(12);
    expect(stuck.verdict).not.toBe("automate-pilot");
  });
});

describe("hoursRisk", () => {
  it("derives hours from the client's own numbers", () => {
    const { hoursPerWeek, annualHours } = hoursRisk(workflow);
    expect(hoursPerWeek).toBeCloseTo((40 * 25) / 60, 1);
    expect(annualHours).toBeCloseTo(((40 * 25) / 60) * 48, 1);
  });
});
