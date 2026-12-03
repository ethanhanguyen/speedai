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
  it("processes the seeded inbox end-to-end: triage, approval-gated replies, run history, digest", async () => {
    const settings = testSettings(db, {
      workspace: {
        runtime: { queue: { pollIntervalMs: 25 } },
        workflow: { inbox: { runHistoryDir: historyDir } },
        approval: {
          pollIntervalMs: 10,
          enabledChannels: ["console", "email"],
          email: { ownerAddress: "owner@acme.test", replyFolder: "Approvals" },
          roles: { owner: ["owner@acme.test"] },
        },
      },
    });
    const adapter = new MockEmailAdapter(seedInbox());
    const app = createInboxApp({
      settings,
      sql: db.appSql,
      migrationSql: db.adminSql,
      adapter,
      // No model configured at all: the rules path must carry CI (zero API cost).
    });
    await app.start();

    const taskIds = await app.ingestInbox();
    expect(taskIds).toHaveLength(9);
    // The seven autonomous runs complete; the two action-needed ones park in the
    // approval queue — poll until exactly those two pending approvals exist.
    const approvalDeadline = Date.now() + 30_000;
    for (;;) {
      const rows = await db.appSql`SELECT count(*)::int AS n FROM approval.requests WHERE workspace_id = ${app.config.workspaceId} AND status = 'pending'`;
      if (Number((rows[0] as unknown as { n: number }).n) === 2) {
        break;
      }
      if (Date.now() > approvalDeadline) {
        throw new Error("expected 2 pending approvals within 30s");
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }

    // The owner approves via the email channel: reply emails land in the reply
    // folder, the app's receive path parses them into audited decisions.
    const pending = await db.appSql`SELECT id, tool FROM approval.requests WHERE workspace_id = ${app.config.workspaceId} AND status = 'pending' ORDER BY requested_at`;
    expect(pending).toHaveLength(2);
    expect(pending.map((row) => String(row.tool))).toEqual(["send-reply", "send-reply"]);
    const replyFolder = settings.approval.email?.replyFolder ?? "Approvals";
    pending.forEach((row, index) => {
      adapter.add({
        id: `reply-${String(index)}`,
        from: "owner@acme.test",
        subject: `Re: [approval:${String(row.id)}] send-reply`,
        body: "approve\n",
        receivedAt: new Date().toISOString(),
        folder: replyFolder,
      });
    });
    // The reply poller (started with the app) races this manual pass — either path
    // may apply a given reply first; what matters is that both approvals land.
    await app.processApprovalReplies();
    const decidedDeadline = Date.now() + 30_000;
    for (;;) {
      const rows = await db.appSql`SELECT count(*)::int AS n FROM approval.requests WHERE workspace_id = ${app.config.workspaceId} AND status = 'pending'`;
      if (Number((rows[0] as unknown as { n: number }).n) === 0 || Date.now() > decidedDeadline) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }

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
      // terminal "complete" step happens after this snapshot. The v2 graph (M3.5)
      // routes urgent senders off the draft path before the missing-info route.
      const expectedSteps = expected.label === "urgent"
        ? ["begin", "load-email", "classify", "route-urgency", "outputs", "run-history"]
        : ["begin", "load-email", "classify", "route-urgency", "route-missing-info", "reply", "outputs", "run-history"];
      expect(history.steps.map((s) => s.name)).toEqual(expectedSteps);

      // Action-needed emails carry the approval trail end-to-end in the log:
      // request → decision → executed action. Others have none.
      if (expected.label === "action-needed") {
        expect(events.some((e) => e.type === "approval.request")).toBe(true);
        const decision = events.find((e) => e.type === "approval.decision");
        expect(decision?.payload).toMatchObject({ decision: "approve", actor: "owner@acme.test", channel: "email" });
        expect(events.some((e) => e.type === "action.executed")).toBe(true);
      } else {
        expect(events.some((e) => e.type === "approval.request")).toBe(false);
      }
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

    await app.stop();
  }, 120_000);
});
