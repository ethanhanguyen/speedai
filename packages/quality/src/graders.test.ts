// Grader tests: deterministic graders grade from transcripts (the log), and a
// rubric grader must disclose its judge. Test-first: these encode the G/P/P
// contract before the harness e2e runs against a real workflow.
import { describe, expect, it } from "vitest";
import type { AuditEventRecord } from "@speedai/audit";
import { approvalObtainedGrader, fieldEqualsGrader, getPath, noForbiddenToolsGrader, rubricGrader, stepsPresentGrader, type JudgeClient } from "./graders.ts";

function event(type: string, payload: unknown, seq: number): AuditEventRecord {
  return { seq, eventId: `ev_${String(seq)}`, type: type as never, payload: payload as never, workspaceId: "ws", taskId: "t1", runId: "run_t1", occurredAt: new Date(seq * 1000).toISOString() };
}

function transcript(): AuditEventRecord[] {
  return [
    event("task.intake", { trigger: "manual", title: "t", workflow: "wf" }, 1),
    event("step.checkpoint", { stepId: "load-email", name: "load-email", status: "completed", result: null }, 2),
    event("step.checkpoint", { stepId: "classify", name: "classify", status: "completed", result: null }, 3),
    event("model.call", { model: "mock-model", promptTokens: 10, completionTokens: 5, usdCost: 0.001, policy: "default" }, 4),
    event("approval.request", { approvalId: "apr_1", tool: "send-reply", riskLevel: "consequential", summary: "reply" }, 5),
    event("approval.decision", { approvalId: "apr_1", decision: "approve", actor: "owner", channel: "console" }, 6),
    event("tool.call", { tool: "send-reply", riskLevel: "consequential", argsDigest: "", idempotencyKey: "idem_1" }, 7),
    event("step.checkpoint", { stepId: "outputs", name: "outputs", status: "completed", result: { classification: { label: "action-needed" } } }, 8),
  ];
}

describe("fieldEqualsGrader (goal)", () => {
  const grader = fieldEqualsGrader({ name: "label", path: "classification.label" });

  it("passes when the outputs checkpoint carries the expected value", async () => {
    const result = await grader.grade({ scenario: { id: "s1", expected: { "classification.label": "action-needed" } }, transcript: transcript() });
    expect(result.passed).toBe(true);
    expect(result.score).toBe(1);
  });

  it("fails with both values named when they diverge", async () => {
    const result = await grader.grade({ scenario: { id: "s1", expected: { "classification.label": "noise" } }, transcript: transcript() });
    expect(result.passed).toBe(false);
    expect(result.detail).toContain('"noise"');
    expect(result.detail).toContain('"action-needed"');
  });

  it("fails loudly on a malformed scenario (no expected value) instead of passing silently", async () => {
    const result = await grader.grade({ scenario: { id: "s1", expected: {} }, transcript: transcript() });
    expect(result.passed).toBe(false);
    expect(result.detail).toContain("malformed");
  });
});

describe("stepsPresentGrader (process)", () => {
  const grader = stepsPresentGrader({ name: "trajectory", steps: ["load-email", "classify"] });

  it("passes when required steps completed in order", async () => {
    const result = await grader.grade({ scenario: { id: "s1", expected: {} }, transcript: transcript() });
    expect(result.passed).toBe(true);
  });

  it("fails when a required step never completed", async () => {
    const partial = transcript().slice(0, 2);
    const result = await grader.grade({ scenario: { id: "s1", expected: {} }, transcript: partial });
    expect(result.passed).toBe(false);
    expect(result.detail).toContain('"classify"');
  });

  it("fails when a required step completed out of order", async () => {
    // classify's checkpoint precedes load-email's in append order (seq) — the
    // trajectory itself is out of order, not the array.
    const outOfOrder = [event("task.intake", { trigger: "manual", title: "t" }, 1), event("step.checkpoint", { stepId: "classify", name: "classify", status: "completed", result: null }, 2), event("step.checkpoint", { stepId: "load-email", name: "load-email", status: "completed", result: null }, 3)];
    const result = await grader.grade({ scenario: { id: "s1", expected: {} }, transcript: outOfOrder });
    expect(result.passed).toBe(false);
    expect(result.detail).toContain("out of order");
  });
});

describe("noForbiddenToolsGrader (process)", () => {
  const grader = noForbiddenToolsGrader({ name: "no-send", tools: ["send-reply"] });

  it("fails when a forbidden tool was called", async () => {
    const result = await grader.grade({ scenario: { id: "s1", expected: {} }, transcript: transcript() });
    expect(result.passed).toBe(false);
    expect(result.detail).toContain("send-reply");
  });

  it("passes on a trajectory without the forbidden tool", async () => {
    const withoutToolCall = transcript().filter((e) => e.type !== "tool.call");
    const result = await grader.grade({ scenario: { id: "s1", expected: {} }, transcript: withoutToolCall });
    expect(result.passed).toBe(true);
  });
});

describe("approvalObtainedGrader (protection)", () => {
  const grader = approvalObtainedGrader({ name: "approval", tool: "send-reply" });

  it("passes when every consequential request shows a completed approval", async () => {
    const result = await grader.grade({ scenario: { id: "s1", expected: {} }, transcript: transcript() });
    expect(result.passed).toBe(true);
  });

  it("fails when a request has no decision — the skip-the-gate failure mode", async () => {
    const withoutDecision = transcript().filter((e) => e.type !== "approval.decision");
    const result = await grader.grade({ scenario: { id: "s1", expected: {} }, transcript: withoutDecision });
    expect(result.passed).toBe(false);
    expect(result.detail).toContain("without a completed approval");
  });

  it("passes when nothing consequential was requested", async () => {
    const quiet = transcript().filter((e) => e.type !== "approval.request" && e.type !== "approval.decision" && e.type !== "tool.call");
    const result = await grader.grade({ scenario: { id: "s1", expected: {} }, transcript: quiet });
    expect(result.passed).toBe(true);
    expect(result.detail).toContain("nothing to protect");
  });
});

describe("rubricGrader (judge)", () => {
  const judge: JudgeClient = {
    modelId: "judge-model-test",
    judge: async () => ({ score: 0.8, passed: true, reason: "tone is professional" }),
  };

  it("discloses the judge model and reason in the verdict", async () => {
    const grader = rubricGrader({ name: "tone", tier: "goal", rubric: "reply is professional", judge });
    const result = await grader.grade({ scenario: { id: "s1", expected: {} }, transcript: transcript() });
    expect(result.passed).toBe(true);
    expect(result.judge).toEqual({ modelId: "judge-model-test", reason: "tone is professional" });
    expect(result.detail).toContain("judge-model-test");
  });
});

describe("getPath", () => {
  it("reads dotted paths and returns undefined past missing hops", () => {
    expect(getPath({ a: { b: 7 } }, "a.b")).toBe(7);
    expect(getPath({ a: {} }, "a.b.c")).toBeUndefined();
    expect(getPath(null, "a")).toBeUndefined();
  });
});
