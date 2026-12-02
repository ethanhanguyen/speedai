// The kill-the-worker gate (M1b acceptance): start a run, SIGKILL the worker
// mid-step, restart in a fresh process, and assert — 5× with zero flakes — that the
// run resumes from its last checkpoint and the audit log alone reconstructs the
// execution. Uses real child processes: durability must survive process death, not
// just exceptions.
import { spawn, type ChildProcess } from "node:child_process";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readEvents } from "@speedai/audit";
import { createRuntimeTestDb, type RuntimeTestDb } from "./testing.ts";

let db: RuntimeTestDb;

const FIXTURE = join(import.meta.dirname, "..", "test", "killable-worker.ts");
const ITERATIONS = 5;
const SLOW_MS_KILLED = 60_000; // attempt 1: killed long before the slow step finishes
const SLOW_MS_RESUME = 10; // attempt 2: the recovered slow step finishes immediately
const TASK_TIMEOUT_MS = 60_000;
const MARKER_POLL_MS = 50;

function spawnFixture(extraArgs: string[]): { child: ChildProcess; collected: Record<string, string> } {
  const child = spawn(process.execPath, ["--experimental-strip-types", FIXTURE, ...extraArgs], {
    env: {
      ...process.env,
      SPEEDAI_DATABASE_URL: db.appUrl,
      SPEEDAI_DBOS_SYSTEM_URL: db.dbosSystemUrl,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (child.stdout === null) {
    throw new Error("fixture must be spawned with piped stdout");
  }
  const collected: Record<string, string> = {};
  child.stdout.on("data", (chunk: Buffer) => {
    for (const line of chunk.toString().split("\n")) {
      if (!line.startsWith("{")) {
        continue;
      }
      const parsed = JSON.parse(line) as Record<string, string>;
      if (parsed.marker !== undefined) {
        collected[parsed.marker] = parsed.taskId ?? "";
      }
    }
  });
  child.stderr.on("data", (chunk: Buffer) => {
    process.stderr.write(`[fixture] ${chunk.toString()}`);
  });
  return { child, collected };
}

async function waitForMarker(collected: Record<string, string>, marker: string, timeoutMs: number): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const taskId = collected[marker];
    if (taskId !== undefined) {
      return taskId;
    }
    if (Date.now() > deadline) {
      throw new Error(`fixture did not emit marker "${marker}" within ${String(timeoutMs)}ms`);
    }
    await new Promise((resolve) => setTimeout(resolve, MARKER_POLL_MS));
  }
}

async function waitForTaskStatus(db2: RuntimeTestDb, taskId: string, status: string, timeoutMs: number): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const rows = await db2.appSql`SELECT status FROM runtime.tasks WHERE id = ${taskId}::uuid`;
    const current = String(rows[0]?.status);
    if (current === status) {
      return current;
    }
    if (Date.now() > deadline) {
      throw new Error(`task ${taskId} did not reach "${status}" within ${String(timeoutMs)}ms (last: ${current})`);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

function stopChild(child: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve();
      return;
    }
    child.once("exit", () => resolve());
    child.kill("SIGKILL");
  });
}

beforeAll(async () => {
  db = await createRuntimeTestDb();
}, 120_000);

afterAll(async () => {
  await db?.stop();
}, 120_000);

describe("kill-the-worker: durable resume from the audit log", () => {
  it(`resumes from the last checkpoint and reconstructs the run from the log, ${String(ITERATIONS)}× with zero flakes`, async () => {
    for (let iteration = 0; iteration < ITERATIONS; iteration += 1) {
      const workspaceId = `ws-kill-${String(iteration)}`;

      // Attempt 1: enqueue + run until mid-"slow", then SIGKILL.
      const first = spawnFixture([`--workspace=${workspaceId}`, `--slow-ms=${String(SLOW_MS_KILLED)}`, "--enqueue=1"]);
      const taskId = await waitForMarker(first.collected, "task-created", 30_000);
      await waitForMarker(first.collected, "slow-started", 30_000);
      first.child.kill("SIGKILL");
      await stopChild(first.child);

      // Attempt 2: fresh process — DBOS recovers the interrupted run at launch.
      const second = spawnFixture([`--workspace=${workspaceId}`, `--slow-ms=${String(SLOW_MS_RESUME)}`]);
      await waitForTaskStatus(db, taskId, "completed", TASK_TIMEOUT_MS);
      await stopChild(second.child);

      // The audit log alone reconstructs the full run. (task.intake predates the
      // run id — it carries taskId only — so scope by workspace; each iteration
      // owns its workspace.)
      const events = (await readEvents(db.appSql, { workspaceId, limit: 200 })).events;

      const intake = events.filter((e) => e.type === "task.intake");
      expect(intake).toHaveLength(1);

      // Resume, not restart: "prepare" completed exactly once — before the kill.
      const prepareCompleted = events.filter(
        (e) => e.type === "step.checkpoint" && (e.payload as { name: string; status: string }).name === "prepare" && (e.payload as { status: string }).status === "completed",
      );
      expect(prepareCompleted).toHaveLength(1);

      // The interrupted step re-ran after recovery: started before the kill and again after.
      const slowStarted = events.filter(
        (e) => e.type === "step.checkpoint" && (e.payload as { name: string }).name === "slow" && (e.payload as { status: string }).status === "started",
      );
      expect(slowStarted.length).toBeGreaterThanOrEqual(2);

      const completed = events.filter(
        (e) => e.type === "task.state" && (e.payload as { to: string }).to === "completed",
      );
      expect(completed).toHaveLength(1);

      // Consequential tool call executed exactly once across the restart.
      const actions = events.filter((e) => e.type === "action.executed");
      expect(actions).toHaveLength(1);
      const executions = await db.appSql`SELECT count(*)::int AS n FROM runtime.tool_executions WHERE workspace_id = ${workspaceId}`;
      expect(Number(executions[0]?.n)).toBe(1);

      const finalRow = await db.appSql`SELECT status FROM runtime.tasks WHERE id = ${taskId}::uuid`;
      expect(String(finalRow[0]?.status)).toBe("completed");
    }
  }, 600_000);
});
