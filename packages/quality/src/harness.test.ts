// Harness aggregation + gate tests, against the real embedded-Postgres audit
// store: the harness grades FROM THE LOG, so its tests write synthetic run
// transcripts and assert on what comes back out of the log. The end-to-end
// harness run over the real workflow lives in apps/inbox.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appendEvents, type AuditEventRecord } from "@speedai/audit";
import { createAuditTestDb, type AuditTestDb } from "@speedai/audit/testing";
import { evaluateHarness, runHarness, type HarnessDeps } from "./harness.ts";
import type { Grader } from "./graders.ts";

function event(workspaceId: string, taskId: string, type: string, payload: unknown, seq: number, occurredAt: string): AuditEventRecord {
  return { seq, eventId: `ev_${String(seq)}`, type: type as never, payload: payload as never, workspaceId, taskId, runId: `run_${taskId}`, occurredAt };
}

function graderAlways(passed: boolean, name: string): Grader {
  return { name, tier: "goal", grade: async () => ({ score: passed ? 1 : 0, passed, detail: passed ? "ok" : "no" }) };
}

const SETTINGS = {
  audit: { insertBatchSize: 10, replayPageSize: 100, exportChunkSize: 100 },
  log: { level: "warn" },
} as never;

let db: AuditTestDb;
beforeAll(async () => {
  db = await createAuditTestDb();
});
afterAll(async () => {
  await db.stop();
});

describe("runHarness (against the real log)", () => {
  it("grades from the log, emits eval.verdict per grader, aggregates accuracy and cost per scenario", async () => {
    // Synthetic completed run: intake, outputs checkpoint (action-needed), one
    // priced model call. The fake execute() writes the transcript, exactly what
    // a real workflow run leaves behind.
    const deps: HarnessDeps = {
      settings: SETTINGS,
      sql: db.appSql,
      workspaceId: "ws",
      workflowName: "wf",
      scenarios: [
        { id: "s1", input: {}, expected: {} },
        { id: "s2", input: {}, expected: {} },
      ],
      graders: [graderAlways(true, "process"), graderAlways(false, "protection")],
      execute: {
        run: async (scenario) => {
          const taskId = `task-${scenario.id}`;
          await appendEvents(
            db.appSql,
            [
              event("ws", taskId, "task.intake", { trigger: "manual", title: scenario.id, workflow: "wf" }, 1, "2026-12-01T09:00:00.000Z"),
              event("ws", taskId, "step.checkpoint", { stepId: "outputs", name: "outputs", status: "completed", result: { label: "action-needed" } }, 2, "2026-12-01T09:00:01.000Z"),
              event("ws", taskId, "model.call", { model: "mock-model", promptTokens: 10, completionTokens: 5, usdCost: 0.002, policy: "default" }, 3, "2026-12-01T09:00:02.000Z"),
            ],
            { batchSize: 10 },
          );
          return { taskId };
        },
      },
    };

    const report = await runHarness(deps);
    expect(report.workflow).toBe("wf");
    expect(report.accuracy).toBe(0); // every scenario fails the protection grader
    expect(report.totalCostUsd).toBeCloseTo(0.004);
    expect(report.costPerScenarioUsd).toBeCloseTo(0.002);
    expect(report.scenarios.every((scenario) => scenario.verdicts.length === 2)).toBe(true);
    expect(report.scenarios.every((scenario) => scenario.latencyMs >= 0)).toBe(true);

    // The verdicts the harness emitted are in the log — one per grader per scenario.
    const page = await (await import("@speedai/audit")).readEvents(db.appSql, { workspaceId: "ws", types: ["eval.verdict"], limit: 100 });
    expect(page.events).toHaveLength(4);
    const harnessVerdicts = page.events.filter((e) => (e.payload as { scenarioId?: string }).scenarioId !== undefined);
    expect(harnessVerdicts).toHaveLength(4);
    expect(harnessVerdicts.every((e) => (e.payload as { passed: boolean; grader: string }).passed === ((e.payload as { grader: string }).grader === "process"))).toBe(true);
  });
});

describe("evaluateHarness (the CI gate)", () => {
  const base = { workflow: "wf", scenarios: [], judgeDisclosure: [], totalCostUsd: 0, costPerScenarioUsd: 0, accuracy: null };

  it("fails with zero scenarios — a gate with no data is not a pass", () => {
    const evaluation = evaluateHarness({ ...base, accuracy: null }, { minAccuracy: 0.9, maxCostPerScenarioUsd: 1 });
    expect(evaluation.ok).toBe(false);
    expect(evaluation.failures[0]).toContain("zero scenarios");
  });

  it("fails below the configured accuracy minimum and above the cost maximum", () => {
    const evaluation = evaluateHarness(
      { ...base, accuracy: 0.8, costPerScenarioUsd: 0.5 },
      { minAccuracy: 0.9, maxCostPerScenarioUsd: 0.1 },
    );
    expect(evaluation.ok).toBe(false);
    expect(evaluation.failures).toHaveLength(2);
    expect(evaluation.failures[0]).toContain("minimum 0.9");
    expect(evaluation.failures[1]).toContain("$0.5000");
  });

  it("passes within both configured gates", () => {
    const evaluation = evaluateHarness(
      { ...base, accuracy: 1, costPerScenarioUsd: 0.01, scenarios: [{ scenarioId: "s", passed: true, verdicts: [], costUsd: 0.01, latencyMs: 5 }] },
      { minAccuracy: 0.9, maxCostPerScenarioUsd: 0.1 },
    );
    expect(evaluation).toEqual({ ok: true, failures: [] });
  });
});
