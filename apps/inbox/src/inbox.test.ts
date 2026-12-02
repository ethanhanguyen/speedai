// End-to-end test of the reference app (M1c): the seeded inbox processed
// end-to-end through the durable runtime with zero external API calls — the
// rules classifier handles everything, no model is even configured, and the
// audit log alone reconstructs every run (history JSON valid, outputs included).
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readEvents } from "@speedai/audit";
import { createRuntimeTestDb, testSettings, waitForTaskStatus, type RuntimeTestDb } from "@speedai/runtime/testing";
import { createInboxApp, MockEmailAdapter, RunHistorySchema, seedInbox } from "./index.ts";

let db: RuntimeTestDb;
let historyDir: string;

const EXPECTED_LABELS: Record<string, { label: string; by: string }> = {
  "em-001": { label: "urgent", by: "rules" },
  "em-002": { label: "urgent", by: "rules" },
  "em-003": { label: "action-needed", by: "rules" },
  "em-004": { label: "action-needed", by: "rules" },
  "em-005": { label: "fyi", by: "rules" },
  "em-006": { label: "fyi", by: "rules" },
  "em-007": { label: "noise", by: "rules" },
  "em-008": { label: "noise", by: "rules" },
  // Deliberately inconclusive: rules pass, LLM disabled → configured fallback.
  "em-009": { label: "fyi", by: "fallback" },
};

beforeAll(async () => {
  db = await createRuntimeTestDb();
  historyDir = await mkdtemp(join(tmpdir(), "inbox-runs-"));
}, 60_000);

afterAll(async () => {
  await db?.stop();
  await rm(historyDir, { recursive: true, force: true });
}, 60_000);

describe("inbox reference app v0 (zero API cost)", () => {
  it("processes the seeded inbox end-to-end: triage, run history, digest", async () => {
    const settings = testSettings(db, {
      workspace: {
        runtime: { queue: { pollIntervalMs: 25 } },
        workflow: { inbox: { runHistoryDir: historyDir } },
      },
    });
    const app = createInboxApp({
      settings,
      sql: db.appSql,
      migrationSql: db.adminSql,
      adapter: new MockEmailAdapter(seedInbox()),
      // No model configured at all: the rules path must carry CI (zero API cost).
    });
    await app.runtime.start();

    const taskIds = await app.ingestInbox();
    expect(taskIds).toHaveLength(9);
    for (const taskId of taskIds) {
      await waitForTaskStatus(db.appSql, taskId, "completed", 30_000);
    }

    // Every classification matches the deterministic rules and is explainable.
    for (const taskId of taskIds) {
      const events = (await readEvents(db.appSql, {
        workspaceId: app.config.workspaceId,
        runId: `run_${taskId}`,
        limit: 100,
      })).events;
      const outputsStep = events.find((e) => e.type === "step.checkpoint" && (e.payload as { name?: string }).name === "outputs" && (e.payload as { status?: string }).status === "completed");
      expect(outputsStep).toBeDefined();
      const outputs = (outputsStep?.payload as { result?: { email?: { id?: string }; classification?: { label: string; reason: string; by: string } } }).result;
      const expected = EXPECTED_LABELS[outputs?.email?.id ?? ""];
      if (expected === undefined) {
        throw new Error(`unexpected email id ${String(outputs?.email?.id)} — fixture not in the expectation map`);
      }
      expect(outputs?.classification?.label).toBe(expected.label);
      expect(outputs?.classification?.by).toBe(expected.by);
      expect(outputs?.classification?.reason.length).toBeGreaterThan(0);

      // Zero API cost: not a single model.call in the rules-only path.
      expect(events.some((e) => e.type === "model.call")).toBe(false);

      // The audit log alone reconstructs the run: history parses and matches.
      const history = RunHistorySchema.parse(JSON.parse(await readFile(join(historyDir, `run_${taskId}.json`), "utf8")));
      expect(history.workflow).toBe("inbox-triage");
      // The history snapshot is written inside the run — before the executor's
      // terminal transition — so the last observed state here is "running".
      expect(history.lastObservedState).toBe("running");
      expect(history.outputs).toMatchObject({ classification: { label: expected.label } });
      // Executor's "begin" checkpoint precedes the workflow's own steps; the
      // terminal "complete" step happens after this snapshot.
      expect(history.steps.map((s) => s.name)).toEqual(["begin", "load-email", "classify", "outputs", "run-history"]);
    }

    // Daily digest stub: emits digest.emitted with the period's real counts.
    const digestTaskId = await app.triggerDigest();
    await waitForTaskStatus(db.appSql, digestTaskId, "completed", 30_000);
    const digestEvents = (await readEvents(db.appSql, {
      workspaceId: app.config.workspaceId,
      types: ["digest.emitted"],
      limit: 10,
    })).events;
    expect(digestEvents).toHaveLength(1);
    expect(digestEvents[0]?.payload).toMatchObject({ tasksProcessed: 9, completed: 9, escalated: 0 });

    const digestHistory = RunHistorySchema.parse(JSON.parse(await readFile(join(historyDir, `run_${digestTaskId}.json`), "utf8")));
    expect(digestHistory.workflow).toBe("inbox-digest");
    expect(digestHistory.toolCalls.map((t) => t.tool)).toEqual(["emit-digest"]);

    await app.runtime.stop();
  }, 120_000);
});
