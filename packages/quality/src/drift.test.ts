// Drift monitor tests against the real log: accuracy drop and cost spike raise
// alerts scoped per workflow; the log-derived cooldown suppresses repeats; a
// thin baseline is never judged (min verdicts).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appendEvents, readEvents } from "@speedai/audit";
import { createAuditTestDb, type AuditTestDb } from "@speedai/audit/testing";
import { createLogger } from "@speedai/config";
import { DRIFT_ACCURACY_ALERT_KIND, DRIFT_COST_ALERT_KIND, runDriftPass, type DriftMonitorDeps } from "./drift.ts";

let wsSeq = 0;
/** Unique workspace per test — the log is shared, so drift scopes must not overlap. */
function freshWs(): string {
  wsSeq += 1;
  return `drift-ws-${String(wsSeq)}`;
}

const NOW = Date.now();
const HOUR = 3_600_000;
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

function deps(workspaceId = "ws", overrides?: { minVerdicts?: number; notify?: DriftMonitorDeps["notify"] }): DriftMonitorDeps {
  return {
    settings: {
      audit: { insertBatchSize: 10, replayPageSize: 100, exportChunkSize: 100 },
      quality: { maxScanEvents: 5_000, accuracyDropThreshold: 0.1, costIncreaseThreshold: 0.25, minVerdictsForDrift: overrides?.minVerdicts ?? 2, driftWindow: "24h", alertCooldown: "6h" },
      log: { level: "warn" },
    } as never,
    sql: db.appSql,
    log: createLogger({ log: { level: "warn" } } as never, { workspaceId }),
    workspaceId,
    ...(overrides?.notify !== undefined ? { notify: overrides.notify } : {}),
  };
}

async function seedWorkflowRun(workspaceId: string, taskId: string, workflow: string, msAgo: number, costUsd: number): Promise<void> {
  await appendEvents(
    db.appSql,
    [
      { type: "task.intake", workspaceId, taskId, payload: { trigger: "emailInbound", title: taskId, workflow }, occurredAt: iso(msAgo) },
      ...(costUsd > 0 ? [{ type: "model.call" as const, workspaceId, taskId, payload: { model: "mock-model", promptTokens: 1, completionTokens: 1, usdCost: costUsd, policy: "default" }, occurredAt: iso(msAgo - 500) }] : []),
    ],
    { batchSize: 10 },
  );
}

async function seedVerdict(workspaceId: string, taskId: string, workflow: string, passed: boolean, msAgo: number): Promise<void> {
  await seedWorkflowRun(workspaceId, taskId, workflow, msAgo, 0);
  await appendEvents(
    db.appSql,
    [{ type: "eval.verdict", workspaceId, taskId, payload: { grader: "trajectory", score: passed ? 1 : 0, passed, scenarioId: null }, occurredAt: iso(msAgo - 200) }],
    { batchSize: 10 },
  );
}

async function alerts(workspaceId: string): Promise<{ kind: string; scope: string | null; severity: string }[]> {
  const page = await readEvents(db.appSql, { workspaceId, types: ["alert.raised"], limit: 100 });
  return page.events.map((e) => e.payload as { kind: string; scope?: string | null; severity: string }).map((payload) => ({ kind: payload.kind, scope: payload.scope ?? null, severity: payload.severity }));
}

describe("runDriftPass", () => {
  it("raises a scoped accuracy alert when the current window drops below the previous by the threshold", async () => {
    const WS = freshWs();
    // Previous window: 100% pass; current: 0% — a full drop.
    await seedVerdict(WS, "d1", "wf-acc", true, 30 * HOUR);
    await seedVerdict(WS, "d2", "wf-acc", true, 29 * HOUR);
    await seedVerdict(WS, "d3", "wf-acc", false, 2 * HOUR);
    await seedVerdict(WS, "d4", "wf-acc", false, 1 * HOUR);

    let notified: { kind: string; severity: string } | undefined;
    const result = await runDriftPass(deps(WS, { notify: async (alert) => {
      notified = alert;
      return { channels: ["log"] };
    } }));

    expect(result.alerts).toBe(1);
    const raised = await alerts(WS);
    expect(raised).toEqual([{ kind: DRIFT_ACCURACY_ALERT_KIND, scope: "wf-acc", severity: "warning" }]);
    expect(notified?.kind).toBe(DRIFT_ACCURACY_ALERT_KIND);
    expect(result.evaluations[0]).toMatchObject({ workflow: "wf-acc", currentAccuracy: 0, previousAccuracy: 1 });
  });

  it("raises a cost alert when per-task cost rises beyond the threshold", async () => {
    const WS = freshWs();
    await seedWorkflowRun(WS, "c1", "wf-cost", 30 * HOUR, 0.001);
    await seedWorkflowRun(WS, "c2", "wf-cost", 1 * HOUR, 0.01); // 10x
    const result = await runDriftPass(deps(WS));
    const raised = await alerts(WS);
    expect(raised.some((alert) => alert.kind === DRIFT_COST_ALERT_KIND && alert.scope === "wf-cost")).toBe(true);
    expect(result.alerts).toBeGreaterThanOrEqual(1);
  });

  it("suppresses a repeat alert inside the cooldown — logged, not re-sent", async () => {
    const WS = freshWs();
    await seedVerdict(WS, "s1", "wf-cool", true, 30 * HOUR);
    await seedVerdict(WS, "s2", "wf-cool", true, 29 * HOUR);
    await seedVerdict(WS, "s3", "wf-cool", false, 2 * HOUR);
    await seedVerdict(WS, "s4", "wf-cool", false, 1 * HOUR);
    const first = await runDriftPass(deps(WS));
    expect(first.alerts).toBe(1);
    const second = await runDriftPass(deps(WS));
    expect(second.alerts).toBe(0);
    expect(second.suppressed).toBe(1);
    expect((await alerts(WS)).filter((alert) => alert.scope === "wf-cool")).toHaveLength(1);
  });

  it("does not judge movement on a thin baseline (min verdicts)", async () => {
    const WS = freshWs();
    await seedVerdict(WS, "n1", "wf-thin", true, 30 * HOUR);
    await seedVerdict(WS, "n2", "wf-thin", false, 1 * HOUR);
    const result = await runDriftPass(deps(WS, { minVerdicts: 5 }));
    expect(result.alerts).toBe(0);
    expect((await alerts(WS)).filter((alert) => alert.scope === "wf-thin")).toHaveLength(0);
  });

  it("keeps alerts scoped per workflow — one workflow's alert cannot cool down another's", async () => {
    const WS = freshWs();
    await seedVerdict(WS, "p1", "wf-a", true, 30 * HOUR);
    await seedVerdict(WS, "p2", "wf-a", true, 29 * HOUR);
    await seedVerdict(WS, "p3", "wf-a", false, 2 * HOUR);
    await seedVerdict(WS, "p4", "wf-a", false, 1 * HOUR);
    await runDriftPass(deps(WS));
    // wf-b now drops too, same kind, different scope — not suppressed.
    await seedVerdict(WS, "p5", "wf-b", true, 30 * HOUR);
    await seedVerdict(WS, "p6", "wf-b", true, 29 * HOUR);
    await seedVerdict(WS, "p7", "wf-b", false, 2 * HOUR);
    await seedVerdict(WS, "p8", "wf-b", false, 1 * HOUR);
    const result = await runDriftPass(deps(WS));
    expect(result.alerts).toBe(1);
    const raised = await alerts(WS);
    expect(raised.filter((alert) => alert.scope === "wf-b")).toHaveLength(1);
  });

  it("raises nothing when there is no baseline to drift from", async () => {
    const WS = freshWs();
    await seedVerdict(WS, "q1", "wf-fresh", false, 1 * HOUR);
    const result = await runDriftPass(deps(WS, { minVerdicts: 1 }));
    expect(result.alerts).toBe(0);
    expect(result.evaluations.find((e) => e.workflow === "wf-fresh")).toMatchObject({ previousAccuracy: null });
  });
});
