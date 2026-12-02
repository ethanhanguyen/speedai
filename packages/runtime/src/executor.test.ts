// Executor integration test (in-process DBOS, one launch per worker): the happy
// path emits the full event chain (intake → state → checkpoints → tool flow),
// config.changed is emitted from loaded-settings changes, and retry exhaustion
// escalates with an audited owner notification.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readEvents } from "@speedai/audit";
import { z } from "zod";
import { createRuntime, type OwnerNotice, type TaskRunner } from "./executor.ts";
import { runIdFor } from "./queue.ts";
import type { ToolSpec } from "./tools.ts";
import { createRuntimeTestDb, testSettings, type RuntimeTestDb } from "./testing.ts";

let db: RuntimeTestDb;
const notifiedNotices: OwnerNotice[] = [];

beforeAll(async () => {
  db = await createRuntimeTestDb();
}, 60_000);

afterAll(async () => {
  await db?.stop();
}, 60_000);

const sendReply: ToolSpec<{ message: string }, { sent: true }> = {
  tool: "send-reply",
  riskLevel: "consequential",
  description: "sends a reply",
  inputSchema: z.object({ message: z.string() }),
  execute: async (args) => ({ sent: true, message: args.message }),
  summary: (args) => `send "${args.message}"`,
};

async function waitForTaskStatus(sql: RuntimeTestDb["appSql"], taskId: string, status: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const rows = await sql`SELECT status FROM runtime.tasks WHERE id = ${taskId}::uuid`;
    if (String(rows[0]?.status) === status) {
      return;
    }
    if (Date.now() > deadline) {
      throw new Error(`task ${taskId} did not reach status "${status}" within ${String(timeoutMs)}ms (last: ${String(rows[0]?.status)})`);
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
}

const POLL_INTERVAL_MS = 50;

describe("runtime executor (durable runs)", () => {
  // DBOS registers workflows globally per process — one runtime, one launch, all
  // scenarios sequential inside a single test.
  it("runs tasks end-to-end: event chain, config.changed, and retry exhaustion → escalation", async () => {
    const settings = testSettings(db, {
      workspace: {
        runtime: {
          queue: { pollIntervalMs: 25 },
          retry: { maxAttempts: 2, intervalSeconds: 0.01, backoffRate: 1 },
        },
      },
    });
    // One runner, two behaviors keyed on the task title — DBOS registers workflows
    // globally per process, so the file uses a single runtime + launch.
    const runner: TaskRunner = async (input, ctx) => {
      if (input.title === "Failing task") {
        await ctx.step("boom", async () => {
          throw new Error("permanent failure");
        });
        return;
      }
      await ctx.step("work", async () => ({ did: true }));
      await ctx.callTool(sendReply, { message: "hello world" });
    };

    const runtime = createRuntime({
      settings,
      sql: db.appSql,
      runner,
      notifier: {
        notify: async (notice) => {
          notifiedNotices.push(notice);
          return { channels: ["test-channel"] };
        },
      },
      configChanges: [{ path: "runtime.queue.pollIntervalMs", layer: "workspace" }],
    });
    await runtime.start();

    // config.changed events, one per loaded-settings change (invariant 3 observability).
    const configEvents = (await readEvents(db.appSql, { workspaceId: "system", types: ["config.changed"], limit: 10 })).events;
    expect(configEvents).toHaveLength(1);
    expect(configEvents[0]?.payload).toEqual({ path: "runtime.queue.pollIntervalMs", layer: "workspace" });

    const { taskId: happyTask } = await runtime.intake.submit({
      workspaceId: "ws-exec",
      trigger: "manual",
      title: "Happy path task",
    });
    await waitForTaskStatus(db.appSql, happyTask, "completed", 30_000);

    // Event chain reconstructs the run end-to-end from the audit log alone.
    const events = (await readEvents(db.appSql, { workspaceId: "ws-exec", runId: runIdFor(happyTask), limit: 100 })).events;
    expect(events.map((e) => e.type)).toEqual([
      "step.checkpoint", // begin started
      "task.state", // queued → running
      "step.checkpoint", // begin completed
      "step.checkpoint", // work started
      "step.checkpoint", // work completed
      "tool.call", // send-reply (consequential, keyed)
      "approval.request", // gate hook point (stub)
      "action.executed", // post-execution record
      "step.checkpoint", // complete started
      "task.state", // running → completed
      "step.checkpoint", // complete completed
    ]);
    expect(events[1]?.payload).toMatchObject({ from: "queued", to: "running" });
    expect(events.at(-2)?.payload).toMatchObject({ from: "running", to: "completed" });

    const rows = await db.appSql`SELECT status FROM runtime.tasks WHERE id = ${happyTask}::uuid`;
    expect(String(rows[0]?.status)).toBe("completed");

    const executions = await db.appSql`SELECT result FROM runtime.tool_executions WHERE workspace_id = 'ws-exec'`;
    expect(executions).toHaveLength(1);

    const { taskId: failingTask } = await runtime.intake.submit({
      workspaceId: "ws-exec-fail",
      trigger: "manual",
      title: "Failing task",
    });
    await waitForTaskStatus(db.appSql, failingTask, "escalated", 30_000);

    const escEvents = (await readEvents(db.appSql, { workspaceId: "ws-exec-fail", runId: runIdFor(failingTask), limit: 100 })).events;
    const escalation = escEvents.find((e) => e.type === "escalation.raised");
    // The reason is the retry-exhaustion error; the original failure text is quoted within it.
    expect((escalation?.payload as { reason: string }).reason).toMatch(/permanent failure/);
    expect(escalation?.payload).toMatchObject({
      attempt: 2, // from config override
      notified: ["test-channel"],
    });
    expect(escEvents.some((e) => e.type === "task.state" && (e.payload as { to: string }).to === "escalated")).toBe(true);
    expect(notifiedNotices.length).toBeGreaterThanOrEqual(1);
    expect(notifiedNotices.at(-1)?.taskId).toBe(failingTask);

    // step.checkpoint shows every retry attempt failing before exhaustion.
    const failedCheckpoints = escEvents.filter((e) => e.type === "step.checkpoint" && (e.payload as { status: string }).status === "failed");
    expect(failedCheckpoints.length).toBe(2);
    await runtime.stop();
  }, 120_000);

});
