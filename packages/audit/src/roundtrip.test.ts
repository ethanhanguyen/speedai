import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadSettings } from "@speedai/config";
import { appendEvents } from "./writer.ts";
import { readEvents, replayRun } from "./reader.ts";
import { auditKnobs } from "./options.ts";
import type { AuditEventInput } from "./registry.ts";
import type { AuditTestDb } from "./testing.ts";
import { createAuditTestDb } from "./testing.ts";

// Settings the way a caller composes them: DSNs from env (secrets), knobs from defaults.
const settings = loadSettings({
  env: {
    SPEEDAI_DATABASE_URL: "postgres://unused-in-tests",
    SPEEDAI_DBOS_SYSTEM_URL: "postgres://unused-in-tests",
  },
}).settings;
const knobs = auditKnobs(settings);

const WS = "ws-roundtrip";

function taskIntake(run: string, title: string): AuditEventInput {
  return { type: "task.intake", workspaceId: WS, taskId: `t-${run}`, runId: `r-${run}`, payload: { trigger: "emailInbound", title } };
}

function stepCheckpoint(run: string, stepId: string, status: "started" | "completed" | "failed"): AuditEventInput {
  return { type: "step.checkpoint", workspaceId: WS, taskId: `t-${run}`, runId: `r-${run}`, payload: { stepId, name: `step-${stepId}`, status } };
}

function modelCall(run: string, model: string, usdCost: number): AuditEventInput {
  return {
    type: "model.call",
    workspaceId: WS,
    taskId: `t-${run}`,
    runId: `r-${run}`,
    payload: { model, promptTokens: 120, completionTokens: 80, usdCost, policy: "default" },
  };
}

let db: AuditTestDb;

beforeEach(async () => {
  db = await createAuditTestDb();
}, 60_000);

afterEach(async () => {
  await db?.stop();
}, 60_000);

describe("audit roundtrip", () => {
  it("writes events, reads them back in order, and replays a run end-to-end from the log", async () => {
    await appendEvents(db.appSql, [taskIntake("1", "Triage inbox"), stepCheckpoint("1", "s1", "started")], knobs.append);
    await appendEvents(db.appSql, [stepCheckpoint("1", "s1", "completed"), modelCall("1", "mock-model", 0.0021), taskIntake("2", "Second task")], knobs.append);

    const page = await readEvents(db.appSql, { workspaceId: WS, limit: knobs.replay.pageSize });
    expect(page.events).toHaveLength(5);
    expect(page.nextSeq).toBeNull();
    expect(page.events.map((e) => e.type)).toEqual([
      "task.intake",
      "step.checkpoint",
      "step.checkpoint",
      "model.call",
      "task.intake",
    ]);

    // Replay task 1 alone reconstructs exactly that run's sequence — by taskId,
    // the one id present on every event including the intake itself.
    const replayed: string[] = [];
    for await (const event of replayRun(db.appSql, { workspaceId: WS, taskId: "t-1", pageSize: knobs.replay.pageSize })) {
      replayed.push(event.type);
    }
    expect(replayed).toEqual(["task.intake", "step.checkpoint", "step.checkpoint", "model.call"]);

    // Workspace filter isolates workspaces (no cross-leak).
    const otherWs = await readEvents(db.appSql, { workspaceId: "ws-other", limit: knobs.replay.pageSize });
    expect(otherWs.events).toHaveLength(0);
  }, 60_000);

  it("rejects events not declared in the registry", async () => {
    const rogue = { type: "rogue.event", workspaceId: WS, payload: {} } as unknown as AuditEventInput;
    await expect(appendEvents(db.appSql, [rogue], { batchSize: 10 })).rejects.toThrow(/must be declared in EVENT_REGISTRY/);
  }, 60_000);

  it("rejects malformed payloads against the registered zod schema", async () => {
    const bad = { type: "task.intake", workspaceId: WS, payload: { trigger: "carrier-pigeon", title: "x" } } as unknown as AuditEventInput;
    await expect(appendEvents(db.appSql, [bad], { batchSize: 10 })).rejects.toThrow();
  }, 60_000);

  it("keeps total append order under concurrent writers (seq is monotonic)", async () => {
    const mk = (n: number): AuditEventInput => ({
      type: "task.state",
      workspaceId: WS,
      taskId: "t-c",
      runId: "r-c",
      payload: { from: "queued", to: `state-${n}`, reason: "concurrency" },
    });
    await Promise.all([
      appendEvents(db.appSql, Array.from({ length: 10 }, (_, i) => mk(i)), knobs.append),
      appendEvents(db.appSql, Array.from({ length: 10 }, (_, i) => mk(100 + i)), knobs.append),
    ]);
    const page = await readEvents(db.appSql, { workspaceId: WS, runId: "r-c", limit: knobs.replay.pageSize });
    expect(page.events).toHaveLength(20);
    const seqs = page.events.map((e) => e.seq);
    expect([...seqs].sort((a, b) => a - b)).toEqual(seqs);
  }, 60_000);
});
