// The review pass has content now — these tests pin every stated finding rule
// and the ack contract the deliver flow depends on (stable ids, no inference).
import { describe, expect, it } from "vitest";
import { isGenericSystemOfRecord, reviewFindings } from "./findings.ts";
import type { ScanInput, TriageInput, WorkflowDiagnosis } from "./schema.ts";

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

const input: ScanInput = { triage, workflows: [workflow] };

describe("reviewFindings", () => {
  it("a clean workflow raises nothing", () => {
    expect(reviewFindings(input)).toEqual([]);
  });

  it("flags rules-most against never-caught — the contradiction the review must read", () => {
    const findings = reviewFindings({ triage, workflows: [{ ...workflow, errorDetection: "never-caught" }] });
    const finding = findings.find((f) => f.id === "rules-most-errors-never-caught");
    expect(finding?.severity).toBe("confirm");
    expect(finding?.questionIds).toContain("rulesWritable");
    expect(finding?.questionIds).toContain("errorDetection");
  });

  it("flags a short workflow with no detection", () => {
    const findings = reviewFindings({ triage, workflows: [{ ...workflow, steps: 4, errorDetection: "never-caught" }] });
    expect(findings.some((f) => f.id === "few-steps-never-caught")).toBe(true);
  });

  it("flags implausible hours without correcting them", () => {
    const findings = reviewFindings({ triage, workflows: [{ ...workflow, volumePerWeek: 200, minutesPerCase: 30 }] });
    const finding = findings.find((f) => f.id === "hours-plausibility");
    expect(finding?.severity).toBe("question");
    expect(finding?.statement).toContain("100"); // 200 × 30 / 60 — the client's own math, shown back
  });

  it("flags a medium named as a system of record", () => {
    const findings = reviewFindings({ triage, workflows: [{ ...workflow, systemOfRecord: "email" }] });
    expect(findings.some((f) => f.id === "sor-generic")).toBe(true);
    expect(reviewFindings({ triage, workflows: [{ ...workflow, systemOfRecord: "Clio matter records" }] }).some((f) => f.id === "sor-generic")).toBe(false);
  });

  it("flags a workflow calling itself automate-ready under human-always authority", () => {
    const automateReady: WorkflowDiagnosis = {
      ...workflow,
      errorCost: "low",
      errorDetection: "caught-in-review",
      rulesWritable: "most",
      steps: 4,
    };
    const findings = reviewFindings({ triage: { ...triage, authority: "human-always" }, workflows: [automateReady] });
    expect(findings.some((f) => f.id === "authority-mismatch")).toBe(true);
  });

  it("ids are stable and severity is typed", () => {
    for (const finding of reviewFindings({ triage, workflows: [{ ...workflow, errorDetection: "never-caught", steps: 3 }] })) {
      expect(finding.id).toMatch(/^[a-z-]+$/);
      expect(["confirm", "question"]).toContain(finding.severity);
      expect(finding.statement.length).toBeGreaterThan(0);
    }
  });
});

describe("isGenericSystemOfRecord", () => {
  it("matches media, not systems, case-insensitively", () => {
    expect(isGenericSystemOfRecord("Email")).toBe(true);
    expect(isGenericSystemOfRecord("spreadsheets")).toBe(true);
    expect(isGenericSystemOfRecord("  Excel files  ")).toBe(true);
    expect(isGenericSystemOfRecord("practice management system")).toBe(false);
    expect(isGenericSystemOfRecord("")).toBe(false);
  });
});
