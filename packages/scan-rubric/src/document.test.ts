// The decision document must contain exactly what the brand claims: stated
// method, stated caps, no projected savings, no measured numbers without a
// source. These tests enforce the document contract, not just the math.
import { describe, expect, it } from "vitest";
import { buildDecisionDocument } from "./document.ts";
import type { ScanInput, TriageInput, WorkflowDiagnosis } from "./schema.ts";
import { DEFENSIBILITY_AUTOMATE_MINIMUM, DEFENSIBILITY_PILOT_MINIMUM } from "./taxonomy.ts";

const triage: TriageInput = {
  industry: "accounting",
  weeklyHours: 30,
  consequence: "binding",
  rules: "partial",
  authority: "human-exceptions",
  workflowName: "bookkeeping close",
};

const workflow: WorkflowDiagnosis = {
  name: "bookkeeping close",
  trigger: "month end calendar",
  steps: 8,
  volumePerWeek: 12,
  minutesPerCase: 90,
  errorCost: "moderate",
  rulesWritable: "partial",
  systemOfRecord: "accounting system",
  errorDetection: "caught-late",
  reversibility: "with-effort",
};

const input: ScanInput = { triage, workflows: [workflow] };

describe("buildDecisionDocument", () => {
  const doc = buildDecisionDocument(input);

  it("states its method", () => {
    expect(doc.method).toMatch(/traces to an answer/i);
    expect(doc.method).toMatch(/no AI inference/i);
  });

  it("carries the hours & risk map from the client's own figures", () => {
    expect(doc.hoursRiskMap.rows).toHaveLength(1);
    expect(doc.hoursRiskMap.rows[0]?.hoursPerWeek).toBeCloseTo(18, 1);
    expect(doc.hoursRiskMap.totalHoursPerWeek).toBeGreaterThan(0);
  });

  it("shows the defensibility caps it enforces", () => {
    expect(doc.defensibility.pilotMinimum).toBe(DEFENSIBILITY_PILOT_MINIMUM);
    expect(doc.defensibility.automateMinimum).toBe(DEFENSIBILITY_AUTOMATE_MINIMUM);
    expect(doc.goNoGo.caps.length).toBeGreaterThanOrEqual(3);
  });

  it("keeps a what-stays-human register, always non-empty", () => {
    expect(doc.humanRegister.length).toBeGreaterThanOrEqual(1);
  });

  it("names gates for weak dimensions", () => {
    const row = doc.goNoGo.rows[0];
    expect(row?.gates.length).toBeGreaterThanOrEqual(1);
    expect(row?.gates.some((gate) => gate.includes("scored"))).toBe(true);
  });

  it("ships no measured results until a source exists (Phase E)", () => {
    expect(doc.measuredResults).toBeUndefined();
  });

  it("states exclusions and never asks for uploads", () => {
    expect(doc.exclusions.some((line) => line.includes("never asks for uploads"))).toBe(true);
  });

  it("carries the taxonomy so scan data flows into pilots untouched", () => {
    expect(doc.taxonomy.length).toBeGreaterThanOrEqual(5);
    expect(doc.taxonomy.map((m) => m.id)).toContain("hours_returned");
  });

  it("stamps the rubric version — a delivered document stays reproducible", () => {
    expect(doc.rubricVersion).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("reconciles triage with the per-workflow calls", () => {
    const automateReady: WorkflowDiagnosis = {
      ...workflow,
      errorCost: "low",
      errorDetection: "caught-in-review",
      rulesWritable: "most",
      steps: 4,
    };
    const weakWorkflow: WorkflowDiagnosis = { ...workflow, errorDetection: "never-caught", reversibility: "never" };
    // fit triage + a pilot-ready workflow → aligned
    const aligned = buildDecisionDocument({
      triage: { ...triage, rules: "most", authority: "rules-decide", consequence: "advisory" },
      workflows: [automateReady],
    });
    expect(aligned.triage.verdict).toBe("fit");
    expect(aligned.reconciliation.status).toBe("aligned");
    // fit triage + nothing clears the bar → the gap is in the workflows
    const ready = buildDecisionDocument({
      triage: { ...triage, rules: "most", authority: "rules-decide", consequence: "advisory" },
      workflows: [weakWorkflow],
    });
    expect(ready.reconciliation.status).toBe("practice-ready-workflows-not");
    expect(ready.reconciliation.statement).toContain("workflows");
    const lagging = buildDecisionDocument({
      triage: { ...triage, rules: "none", authority: "human-always", weeklyHours: 2 },
      workflows: [automateReady],
    });
    expect(lagging.triage.verdict).toBe("not-yet");
    expect(lagging.reconciliation.status).toBe("workflows-ready-practice-not");
  });
});
