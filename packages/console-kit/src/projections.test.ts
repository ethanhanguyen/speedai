// Unit tests for the pure projection layer: view models built from crafted event
// streams — the same builders the live console integration test exercises
// against a running inbox instance.
import { describe, expect, it } from "vitest";
import type { AuditEventInput, AuditEventRecord, AuditEventType } from "@speedai/audit";
import { parseEventRecord } from "@speedai/audit";
import { buildApprovalsCard, buildCaseView, buildDigestView, buildQueueCard, buildQualityCard, buildReplay, buildRunList, buildSpendCard, buildTrace, describeEvent, statusLabel } from "./projections.ts";

let seqCounter = 0;

/** Materialize a typed event input into the record shape the reader returns. */
function record<T extends AuditEventType>(input: AuditEventInput<T>): AuditEventRecord<T> {
  seqCounter += 1;
  return parseEventRecord({
    seq: seqCounter,
    eventId: `evt_${String(seqCounter)}`,
    type: input.type,
    payload: input.payload,
    workspaceId: input.workspaceId,
    taskId: input.taskId ?? null,
    runId: input.runId ?? null,
    occurredAt: input.occurredAt ?? new Date(Date.now() + seqCounter).toISOString(),
  }) as AuditEventRecord<T>;
}

describe("queue card projection", () => {
  it("tracks intake → state transitions and escalation counts", () => {
    const model = buildQueueCard([
      record({ type: "task.intake", workspaceId: "w", taskId: "t1", payload: { trigger: "emailInbound", title: "Handle refund" } }),
      record({ type: "task.intake", workspaceId: "w", taskId: "t2", payload: { trigger: "schedule", title: "Daily digest" } }),
      record({ type: "task.state", workspaceId: "w", taskId: "t1", payload: { from: "queued", to: "running", reason: "claimed" } }),
      record({ type: "escalation.raised", workspaceId: "w", taskId: "t1", payload: { reason: "retry exhaustion", attempt: 1, notified: ["owner"] } }),
      record({ type: "task.state", workspaceId: "w", taskId: "t2", payload: { from: "queued", to: "completed", reason: "done" } }),
    ]);
    expect(model.tasks).toHaveLength(2);
    const t1 = model.tasks.find((task) => task.taskId === "t1");
    expect(t1?.status).toBe("running");
    expect(t1?.escalations).toBe(1);
    expect(t1?.title).toBe("Handle refund");
    const t2 = model.tasks.find((task) => task.taskId === "t2");
    expect(t2?.status).toBe("completed");
    expect(t2?.escalations).toBe(0);
  });

  it("uses business-language status labels (jargon audit)", () => {
    expect(statusLabel("queued")).toBe("Waiting");
    expect(statusLabel("running")).toBe("In progress");
    expect(statusLabel("completed")).toBe("Done");
    expect(statusLabel("escalated")).toBe("Needs attention");
  });
});

describe("approvals card projection", () => {
  it("pairs requests with decisions and attributes them", () => {
    const model = buildApprovalsCard([
      record({ type: "approval.request", workspaceId: "w", taskId: "t1", payload: { approvalId: "a1", tool: "send-reply", riskLevel: "consequential", summary: "Reply to Acme" } }),
      record({ type: "approval.request", workspaceId: "w", taskId: "t2", payload: { approvalId: "a2", tool: "send-reply", riskLevel: "consequential", summary: "Reply to Beta" } }),
      record({ type: "approval.decision", workspaceId: "w", taskId: "t1", payload: { approvalId: "a1", decision: "approve", actor: "owner@example.test", channel: "email", edits: null } }),
    ]);
    expect(model.pending.map((approval) => approval.approvalId)).toEqual(["a2"]);
    expect(model.decided).toHaveLength(1);
    expect(model.decided[0]?.decision).toMatchObject({ decision: "approve", actor: "owner@example.test", channel: "email" });
  });

  it("surfaces info asks (M3.5) as questions with the answer in the decision trail", () => {
    const model = buildApprovalsCard([
      record({ type: "approval.request", workspaceId: "w", taskId: "t1", payload: { approvalId: "q1", tool: "ask:missing-info", summary: "What is the invoice number?", kind: "info", question: "What is the invoice number?" } }),
      record({ type: "approval.decision", workspaceId: "w", taskId: "t1", payload: { approvalId: "q1", decision: "answer", actor: "owner@example.test", channel: "email", kind: "info", answer: "INV-2231", edits: null } }),
      record({ type: "approval.request", workspaceId: "w", taskId: "t2", payload: { approvalId: "a2", tool: "send-reply", riskLevel: "consequential", summary: "Reply to Beta" } }),
    ]);
    const answered = model.decided[0];
    expect(answered?.kind).toBe("info");
    expect(answered?.question).toBe("What is the invoice number?");
    expect(answered?.decision).toMatchObject({ decision: "answer", actor: "owner@example.test", channel: "email" });
    // The pending action approval is untouched; legacy events (no kind) stay actions.
    expect(model.pending.map((approval) => approval.approvalId)).toEqual(["a2"]);
    expect(model.pending[0]?.kind).toBe("action");
    expect(model.pending[0]?.question).toBeNull();
  });
});

describe("quality card projection", () => {
  it("is empty-state honest before the sampler produces verdicts (M3)", () => {
    expect(buildQualityCard([])).toEqual({ verdicts: 0, passed: 0, accuracy: null, alerts: [] });
  });

  it("computes accuracy from verdicts and lists alerts", () => {
    const model = buildQualityCard([
      record({ type: "eval.verdict", workspaceId: "w", payload: { grader: "label-match", score: 1, passed: true } }),
      record({ type: "eval.verdict", workspaceId: "w", payload: { grader: "label-match", score: 0, passed: false } }),
      record({ type: "alert.raised", workspaceId: "w", payload: { kind: "drift", severity: "warning", message: "accuracy down" } }),
    ]);
    expect(model.verdicts).toBe(2);
    expect(model.accuracy).toBe(0.5);
    expect(model.alerts).toHaveLength(1);
  });
});

describe("digest view projection", () => {
  it("attaches actions executed inside the digest window", () => {
    const now = Date.now();
    const model = buildDigestView([
      record({ type: "action.executed", workspaceId: "w", taskId: "t1", payload: { action: "send-reply", target: "acme@x.test", approvalId: "a1" } }),
      record({ type: "digest.emitted", workspaceId: "w", taskId: "t9", payload: { periodStart: new Date(now - 86_400_000).toISOString(), periodEnd: new Date(now + 86_400_000).toISOString(), tasksProcessed: 3, completed: 2, escalated: 1 } }),
    ]);
    expect(model.digests).toHaveLength(1);
    expect(model.digests[0]?.actions).toEqual([{ action: "send-reply", target: "acme@x.test" }]);
  });
});

describe("trace + replay projections", () => {
  it("renders a one-line summary for every event type without dropping payloads", () => {
    const events = [
      record({ type: "task.intake", workspaceId: "w", taskId: "t1", runId: "run_t1", payload: { trigger: "emailInbound", title: "Handle refund" } }),
      record({ type: "step.checkpoint", workspaceId: "w", taskId: "t1", runId: "run_t1", payload: { stepId: "s1", name: "classify", status: "completed", result: { label: "fyi" } } }),
      record({ type: "tool.call", workspaceId: "w", taskId: "t1", runId: "run_t1", payload: { tool: "categorize", riskLevel: "read", argsDigest: "digest-1" } }),
    ];
    const trace = buildTrace("t1", events);
    expect(trace.entries.map((entry) => entry.type)).toEqual(["task.intake", "step.checkpoint", "tool.call"]);
    expect(trace.entries[0]?.summary).toContain("Handle refund");
    expect(trace.entries[1]?.payload).toEqual({ stepId: "s1", name: "classify", status: "completed", result: { label: "fyi" } });
    for (const entry of trace.entries) {
      expect(entry.summary.length).toBeGreaterThan(0);
    }
  });

  it("replay keeps the full ordered stream and the task title", () => {
    const events = [
      record({ type: "task.intake", workspaceId: "w", taskId: "t1", payload: { trigger: "manual", title: "Handle refund" } }),
      record({ type: "task.state", workspaceId: "w", taskId: "t1", payload: { from: "queued", to: "completed", reason: "done" } }),
    ];
    const replay = buildReplay(events);
    expect(replay.title).toBe("Handle refund");
    expect(replay.steps.map((step) => step.entry.type)).toEqual(["task.intake", "task.state"]);
  });

  it("describes an approval decision in business language", () => {
    const line = describeEvent(record({ type: "approval.decision", workspaceId: "w", taskId: "t1", payload: { approvalId: "a1", decision: "approve", actor: "owner", channel: "console" } }));
    expect(line).toBe("Approval approve by owner via console");
  });
});

describe("run list projection", () => {
  it("carries the trigger alongside the queue card's state", () => {
    const model = buildRunList([
      record({ type: "task.intake", workspaceId: "w", taskId: "t1", payload: { trigger: "emailInbound", title: "Handle refund" } }),
      record({ type: "task.state", workspaceId: "w", taskId: "t1", payload: { from: "queued", to: "escalated", reason: "retries exhausted" } }),
    ]);
    expect(model.runs[0]).toMatchObject({ taskId: "t1", trigger: "emailInbound", status: "escalated", escalations: 0 });
  });
});

describe("spend card projection (M3)", () => {
  it("rolls model.call spend up by day and by model, straight from the log", () => {
    const model = buildSpendCard([
      record({ type: "model.call", workspaceId: "w", taskId: "t1", payload: { model: "mock-model", promptTokens: 10, completionTokens: 5, usdCost: 0.001, policy: "default" } }),
      record({ type: "model.call", workspaceId: "w", taskId: "t2", payload: { model: "mock-strong", promptTokens: 10, completionTokens: 5, usdCost: 0.02, policy: "quality-max" } }),
      record({ type: "model.call", workspaceId: "w", taskId: "t3", payload: { model: "mock-strong", promptTokens: 10, completionTokens: 5, usdCost: 0.03, policy: "quality-max" } }),
    ]);
    expect(model.totalUsd).toBeCloseTo(0.051);
    expect(model.byModel).toEqual([
      { model: "mock-model", calls: 1, usd: 0.001 },
      { model: "mock-strong", calls: 2, usd: 0.05 },
    ]);
  });

  it("shows its empty state when no model call exists", () => {
    const model = buildSpendCard([record({ type: "task.intake", workspaceId: "w", taskId: "t1", payload: { trigger: "manual", title: "t" } })]);
    expect(model.totalUsd).toBe(0);
    expect(model.byModel).toEqual([]);
    expect(model.byDay).toEqual([]);
  });
});

describe("case view projection (M4)", () => {
  it("groups runs by the caseId on their task.intake payload — the log is the only source", () => {
    const events: AuditEventInput[] = [
      { type: "task.intake", workspaceId: "ws", taskId: "t1", payload: { trigger: "emailInbound", title: "first run", caseId: "case-1" } },
      { type: "task.intake", workspaceId: "ws", taskId: "t2", payload: { trigger: "emailInbound", title: "unattached run" } },
      { type: "task.intake", workspaceId: "ws", taskId: "t3", payload: { trigger: "manual", title: "second run", caseId: "case-1" } },
      { type: "task.state", workspaceId: "ws", taskId: "t1", payload: { from: "queued", to: "completed", reason: "runner finished" } },
      { type: "task.state", workspaceId: "ws", taskId: "t3", payload: { from: "queued", to: "running", reason: "claimed by worker" } },
    ];
    const model = buildCaseView(events.map(record));
    expect(model.cases.length).toBe(1);
    const onlyCase = model.cases[0];
    expect(onlyCase?.caseId).toBe("case-1");
    expect(onlyCase?.runs.map((run) => run.taskId)).toEqual(["t1", "t3"]);
    expect(onlyCase?.runs.map((run) => run.status)).toEqual(["completed", "running"]);
  });
});
