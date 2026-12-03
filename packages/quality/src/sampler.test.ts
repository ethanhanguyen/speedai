// Live sampler tests against the real log: deterministic rate-based picking,
// min-per-window top-up, idempotence across passes (a run graded once is not
// re-graded), and workflow attribution via task.intake.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appendEvents } from "@speedai/audit";
import { createAuditTestDb, type AuditTestDb } from "@speedai/audit/testing";
import { createLogger } from "@speedai/config";
import { runSamplingPass, type SampledWorkflow } from "./sampler.ts";

const NOW = Date.now();
function iso(msAgo: number): string {
  return new Date(NOW - msAgo).toISOString();
}

let db: AuditTestDb;
beforeAll(async () => {
  db = await createAuditTestDb();
});
afterAll(async () => {
  await db.stop();
});

function graderAlways(passed: boolean, name: string) {
  return { name, tier: "process" as const, grade: async () => ({ score: passed ? 1 : 0, passed, detail: "test" }) };
}

async function seedRun(workspaceId: string, taskId: string, workflow: string, msAgo: number, completed = true): Promise<void> {
  await appendEvents(
    db.appSql,
    [
      { type: "task.intake", workspaceId, taskId, payload: { trigger: "emailInbound", title: taskId, workflow }, occurredAt: iso(msAgo) },
      { type: "task.state", workspaceId, taskId, payload: { from: "queued", to: completed ? "completed" : "running", reason: "test" }, occurredAt: iso(msAgo - 100) },
    ],
    { batchSize: 10 },
  );
}

function samplerDeps(workflows: SampledWorkflow[], workspaceId = "ws") {
  return {
    settings: {
      audit: { insertBatchSize: 10, replayPageSize: 100, exportChunkSize: 100 },
      quality: { maxScanEvents: 5_000 },
      log: { level: "warn" },
    } as never,
    sql: db.appSql,
    log: createLogger({ log: { level: "warn" }, workspaceId } as never, { workspaceId }),
    workspaceId,
    workflows,
  };
}

describe("runSamplingPass", () => {
  it("rate 1 samples every completed run of the workflow and emits verdicts to the log", async () => {
    await seedRun("ws", "t1", "inbox-triage", 1000);
    await seedRun("ws", "t2", "inbox-triage", 2000);
    const results = await runSamplingPass(
      samplerDeps([{ name: "inbox-triage", sampling: { rate: 1, min: 0, window: "24h" }, graders: [graderAlways(true, "trajectory")] }]),
    );
    expect(results).toEqual([{ workflow: "inbox-triage", sampled: 2, passed: 2, failed: 0, truncated: false }]);

    const page = await (await import("@speedai/audit")).readEvents(db.appSql, { workspaceId: "ws", types: ["eval.verdict"], limit: 100 });
    expect(page.events).toHaveLength(2);
    expect(page.events.every((e) => (e.payload as { scenarioId?: string | null }).scenarioId == null)).toBe(true);
    expect(page.events.every((e) => e.taskId === "t1" || e.taskId === "t2")).toBe(true);
  });

  it("tops up to the configured minimum regardless of rate", async () => {
    await seedRun("ws", "t3", "wf-min", 1000);
    await seedRun("ws", "t4", "wf-min", 2000);
    await seedRun("ws", "t5", "wf-min", 3000);
    const results = await runSamplingPass(
      samplerDeps([{ name: "wf-min", sampling: { rate: 0, min: 2, window: "24h" }, graders: [graderAlways(true, "trajectory")] }]),
    );
    expect(results[0]?.sampled).toBe(2);
  });

  it("does not re-grade runs already sampled in the window (idempotent passes)", async () => {
    await seedRun("ws", "t6", "wf-idem", 1000);
    await runSamplingPass(samplerDeps([{ name: "wf-idem", sampling: { rate: 1, min: 0, window: "24h" }, graders: [graderAlways(true, "trajectory")] }]));
    const second = await runSamplingPass(samplerDeps([{ name: "wf-idem", sampling: { rate: 1, min: 0, window: "24h" }, graders: [graderAlways(true, "trajectory")] }]));
    expect(second[0]?.sampled).toBe(0);
  });

  it("ignores runs of other workflows and incomplete runs", async () => {
    await seedRun("ws", "t7", "other-workflow", 1000);
    await seedRun("ws", "t8", "wf-skip", 1000, false);
    const results = await runSamplingPass(
      samplerDeps([{ name: "wf-skip", sampling: { rate: 1, min: 0, window: "24h" }, graders: [graderAlways(true, "trajectory")] }]),
    );
    expect(results[0]?.sampled).toBe(0);
  });

  it("ignores runs older than the configured window", async () => {
    await seedRun("ws", "t9", "wf-window", 25 * 3_600_000); // 25h ago, window 24h
    const results = await runSamplingPass(
      samplerDeps([{ name: "wf-window", sampling: { rate: 1, min: 0, window: "24h" }, graders: [graderAlways(true, "trajectory")] }]),
    );
    expect(results[0]?.sampled).toBe(0);
  });

  it("counts failures — verdicts flow to the drift monitor through the log", async () => {
    await seedRun("ws", "t10", "wf-fail", 1000);
    const results = await runSamplingPass(
      samplerDeps([{ name: "wf-fail", sampling: { rate: 1, min: 0, window: "24h" }, graders: [graderAlways(false, "protection")] }]),
    );
    expect(results[0]).toMatchObject({ sampled: 1, passed: 0, failed: 1 });
  });
});
