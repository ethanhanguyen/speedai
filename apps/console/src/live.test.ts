// Live acceptance test (M2b): the console's server-side projections run against
// a REAL running inbox instance — the seeded inbox is processed through the
// durable runtime, then every simple/power view is built from the audit log of
// that run, a decision is submitted through the console path (the approval
// gateway), and the parked run resumes and completes. This is the evidence for
// "cards render from live projections of a running inbox instance".
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApprovalGateway, createConsoleInboxChannel, createDelivery } from "@speedai/approval";
import { auditKnobs, exportEvents, readEvents } from "@speedai/audit";
import { createInboxApp, MockEmailAdapter, seedInbox, type InboxApp } from "@speedai-apps/inbox";
import { createRuntimeTestDb, testSettings, waitForTaskStatus, type RuntimeTestDb } from "@speedai/runtime/testing";
import { auditPage, exportJsonl, runDetail, runList, simpleViews, submitDecision, UnknownRunError } from "./server/projections.ts";
import { setConsoleContext, type ConsoleContext } from "./server/context.ts";

let db: RuntimeTestDb;
let ctx: ConsoleContext;
let pendingApprovalIds: string[];
let app: InboxApp;

beforeAll(async () => {
  db = await createRuntimeTestDb();
  const settings = testSettings(db, {
    workspace: {
      runtime: { queue: { pollIntervalMs: 25 } },
      approval: {
        pollIntervalMs: 10,
        enabledChannels: ["console"],
        roles: { owner: ["owner@acme.test"] },
      },
    },
  });
  app = createInboxApp({
    settings,
    sql: db.appSql,
    migrationSql: db.adminSql,
    adapter: new MockEmailAdapter(seedInbox()),
    // No model: the deterministic rules path carries the run (zero API cost, CI-safe).
  });
  await app.start();
  const taskIds = await app.ingestInbox();
  expect(taskIds).toHaveLength(9);

  // Wait until every task is completed or parked on a pending approval.
  const deadline = Date.now() + 30_000;
  for (;;) {
    const unsettled = await db.appSql`
      SELECT count(*)::int AS n FROM runtime.tasks t
      WHERE t.workspace_id = ${app.config.workspaceId} AND t.status <> 'completed'
        AND NOT EXISTS (SELECT 1 FROM approval.requests r WHERE r.task_id = t.id::text AND r.status = 'pending')
    `;
    if (Number((unsettled[0] as unknown as { n: number }).n) === 0 || Date.now() > deadline) {
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  const pending = await db.appSql`SELECT id FROM approval.requests WHERE workspace_id = ${app.config.workspaceId} AND status = 'pending' ORDER BY requested_at`;
  pendingApprovalIds = pending.map((row) => String(row.id));
  expect(pendingApprovalIds.length).toBeGreaterThan(0);

  ctx = {
    settings,
    sql: db.appSql,
    gateway: createApprovalGateway({ settings, sql: db.appSql, delivery: createDelivery({ settings, channels: [createConsoleInboxChannel({ sql: db.appSql })] }) }),
    workspaceId: app.config.workspaceId,
  };
  setConsoleContext(ctx);
}, 60_000);

afterAll(async () => {
  await app?.stop();
  await db?.stop();
  setConsoleContext(undefined);
}, 60_000);

describe("console v1 over a live inbox instance", () => {
  it("projects the queue card from the live audit log", async () => {
    const views = await simpleViews(ctx);
    expect(views.queue.tasks).toHaveLength(9);
    // The two action-needed emails park in the approval queue; the rest complete.
    expect(views.queue.tasks.filter((task) => task.status === "completed").length).toBe(9 - pendingApprovalIds.length);
    expect(views.approvals.pending.map((approval) => approval.approvalId)).toEqual(pendingApprovalIds);
    expect(views.quality.accuracy).toBeNull(); // honest empty state until M3
  });

  it("projects the power-mode run list and a full trace + replay", async () => {
    const list = await runList(ctx);
    expect(list.runs).toHaveLength(9);
    const completed = list.runs.find((run) => run.status === "completed");
    if (completed === undefined) {
      throw new Error("expected at least one completed run in the live projection");
    }
    const detail = await runDetail(ctx, completed.taskId);
    expect(detail.trace.entries[0]?.type).toBe("task.intake");
    expect(detail.replay.steps.length).toBe(detail.trace.entries.length);
    // The replayed stream contains the run's terminal state transition.
    const terminal = detail.replay.steps.find((step) => step.entry.type === "task.state" && (step.entry.payload as { to?: string }).to === "completed");
    expect(terminal).toBeDefined();
  });

  it("rejects a trace for an unknown run with a typed error", async () => {
    await expect(runDetail(ctx, "00000000-0000-0000-0000-000000000000")).rejects.toBeInstanceOf(UnknownRunError);
  });

  it("an owner decision through the console path resumes the parked run (audited)", async () => {
    const approvalId = pendingApprovalIds[0];
    if (approvalId === undefined) {
      throw new Error("expected a pending approval from the live run");
    }
    const result = await submitDecision(ctx, { approvalId, decision: "approve", actor: "owner@acme.test" });
    expect(result.applied).toBe(true);

    // The approval.decision event is in the log with full attribution…
    const knobs = auditKnobs(ctx.settings);
    const page = await readEvents(ctx.sql, { workspaceId: ctx.workspaceId, types: ["approval.decision"], limit: knobs.replay.pageSize });
    const decision = page.events.find((event) => (event.payload as { approvalId?: string }).approvalId === approvalId);
    expect(decision?.payload).toMatchObject({ decision: "approve", actor: "owner@acme.test", channel: "console" });

    // …the run resumes and completes (the console decision path is a real channel)…
    const approvalRow = await db.appSql`SELECT task_id FROM approval.requests WHERE id = ${approvalId}`;
    const taskId = String(approvalRow[0]?.task_id);
    await waitForTaskStatus(ctx.sql, taskId, "completed", 30_000, 25);

    // …and the projections now show it decided.
    const views = await simpleViews(ctx);
    expect(views.approvals.pending.map((approval) => approval.approvalId)).not.toContain(approvalId);
    const decided = views.approvals.decided.find((approval) => approval.approvalId === approvalId);
    expect(decided?.decision).toMatchObject({ decision: "approve", channel: "console" });
  });

  it("rejects a decision from an actor outside the configured roles", async () => {
    const approvalId = pendingApprovalIds[1];
    if (approvalId === undefined) {
      throw new Error("expected a second pending approval from the live run");
    }
    const result = await submitDecision(ctx, { approvalId, decision: "approve", actor: "intruder@evil.test" });
    expect(result.applied).toBe(false);
    expect(result.reason).toBe("actor not in any approver role");
  });

  it("pages the audit explorer and exports the workspace log as JSONL", async () => {
    const page = await auditPage(ctx, {});
    expect(page.entries.length).toBeGreaterThan(0);
    expect(page.entries[0]?.type).toBe("task.intake"); // the log starts with the first intake
    const next = await auditPage(ctx, { afterSeq: page.nextSeq ?? 0 });
    expect(next.entries[0]?.seq).toBeGreaterThan(page.entries.at(-1)?.seq ?? 0);

    const { text, count } = await exportJsonl(ctx, {});
    const lines = text.trim().split("\n");
    expect(count).toBe(lines.length);
    expect(() => lines.forEach((line) => JSON.parse(line))).not.toThrow();
    const exported = await new Promise<number>((resolve) => {
      let n = 0;
      void exportEvents(ctx.sql, { workspaceId: ctx.workspaceId, chunkSize: ctx.settings.audit.exportChunkSize }, { write() { n += 1; } }).then(() => resolve(n));
    });
    expect(exported).toBe(count);
  });
});
