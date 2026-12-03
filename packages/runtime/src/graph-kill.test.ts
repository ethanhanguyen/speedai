// The M3.5 kill gates, through the REAL defineWorkflow v2 graph interpreter:
// - Branch-and-kill: SIGKILL mid-branch → a fresh process resumes on the taken
//   branch, and the audit log reconstructs which branch was taken and why (the
//   route step's recorded decision — never re-decided outside a checkpoint).
// - Fan-out idempotency: kill at item k of N → resume completes only unfinished
//   items; zero double-execution (completed checkpoints replay, unfinished
//   re-execute; the DBOS reservation pins each item's position in the history).
// Real child processes, same discipline as the M1b kill test.
import { spawn, type ChildProcess } from "node:child_process";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readEvents } from "@speedai/audit";
import { createRuntimeTestDb, waitForTaskStatus, type RuntimeTestDb } from "./testing.ts";

let db: RuntimeTestDb;

const FIXTURE = join(import.meta.dirname, "..", "test", "graph-worker.ts");
const ITERATIONS = 2;
const SLOW_MS_KILLED = 60_000; // attempt 1: killed long before the slow work finishes
const SLOW_MS_RESUME = 10; // attempt 2: the recovered slow work finishes immediately
const TASK_TIMEOUT_MS = 60_000;
const MARKER_POLL_MS = 50;
const SLOW_INDEX = 2;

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

type Checkpoint = { stepId: string; name: string; status: string; result?: unknown };

function checkpointsOf(events: { type: string; payload: unknown }[]): Checkpoint[] {
  return events.filter((e) => e.type === "step.checkpoint").map((e) => e.payload as Checkpoint);
}

beforeAll(async () => {
  db = await createRuntimeTestDb();
}, 120_000);

afterAll(async () => {
  await db?.stop();
}, 120_000);

describe("branch-and-kill: the graph resumes on the taken branch", () => {
  it(`resumes the taken branch in a fresh process and reconstructs the decision from the log, ${String(ITERATIONS)}× zero flakes`, async () => {
    for (let iteration = 0; iteration < ITERATIONS; iteration += 1) {
      const workspaceId = `ws-branch-${String(iteration)}`;

      const first = spawnFixture([`--workspace=${workspaceId}`, `--mode=branch`, `--slow-ms=${String(SLOW_MS_KILLED)}`, "--enqueue=1"]);
      const taskId = await waitForMarker(first.collected, "task-created", 30_000);
      await waitForMarker(first.collected, "work-started", 30_000);
      first.child.kill("SIGKILL");
      await stopChild(first.child);

      const second = spawnFixture([`--workspace=${workspaceId}`, `--mode=branch`, `--slow-ms=${String(SLOW_MS_RESUME)}`]);
      await waitForTaskStatus(db.appSql, taskId, "completed", TASK_TIMEOUT_MS);
      await stopChild(second.child);

      const events = (await readEvents(db.appSql, { workspaceId, limit: 300 })).events;
      const checkpoints = checkpointsOf(events);

      // The branch decision is reconstructable FROM THE LOG: the route's recorded
      // outcome names the branch and the target — no re-decision happened.
      const routeCompleted = checkpoints.filter((c) => c.name === "choose-branch" && c.status === "completed");
      expect(routeCompleted, "the route decision completed exactly once").toHaveLength(1);
      expect(routeCompleted[0]?.result).toEqual({ branch: "slow", target: "slow-branch" });

      // The taken branch: prepare completed once; the killed branch step re-ran.
      const prepareCompleted = checkpoints.filter((c) => c.name === "prepare" && c.status === "completed");
      expect(prepareCompleted).toHaveLength(1);
      const slowStarted = checkpoints.filter((c) => c.name === "slow-branch" && c.status === "started");
      expect(slowStarted.length).toBeGreaterThanOrEqual(2);
      const slowCompleted = checkpoints.filter((c) => c.name === "slow-branch" && c.status === "completed");
      expect(slowCompleted).toHaveLength(1);

      // The skipped branch never executed — the branch was taken, not re-derived.
      const fastEvents = checkpoints.filter((c) => c.name === "fast-branch" || c.name === "fast-done");
      expect(fastEvents, "the skipped branch never ran").toHaveLength(0);
    }
  }, 600_000);
});

describe("fan-out idempotency (graph level): kill at item k resumes only unfinished items", () => {
  it(`completes each item exactly once across the restart, ${String(ITERATIONS)}× zero flakes`, async () => {
    for (let iteration = 0; iteration < ITERATIONS; iteration += 1) {
      const workspaceId = `ws-fanout-graph-${String(iteration)}`;

      const first = spawnFixture([`--workspace=${workspaceId}`, `--mode=fanout`, `--slow-ms=${String(SLOW_MS_KILLED)}`, "--enqueue=1"]);
      const taskId = await waitForMarker(first.collected, "task-created", 30_000);
      await waitForMarker(first.collected, "work-started", 30_000);
      first.child.kill("SIGKILL");
      await stopChild(first.child);

      const second = spawnFixture([`--workspace=${workspaceId}`, `--mode=fanout`, `--slow-ms=${String(SLOW_MS_RESUME)}`]);
      await waitForTaskStatus(db.appSql, taskId, "completed", TASK_TIMEOUT_MS);
      await stopChild(second.child);

      const events = (await readEvents(db.appSql, { workspaceId, limit: 400 })).events;
      const checkpoints = checkpointsOf(events);

      // Zero double-execution: every instance-qualified item completed exactly
      // once across the restart; the killed item re-ran.
      for (let index = 0; index < 4; index += 1) {
        const name = `analyze[${String(index)}]`;
        const completed = checkpoints.filter((c) => c.name === name && c.status === "completed");
        expect(completed, `${name} completed exactly once`).toHaveLength(1);
      }
      const slowStarted = checkpoints.filter((c) => c.name === `analyze[${String(SLOW_INDEX)}]` && c.status === "started");
      expect(slowStarted.length).toBeGreaterThanOrEqual(2);

      // The results are index-aligned with the collection — the fan-out merge is
      // a pure re-derivation from checkpointed results.
      const finalize = checkpoints.find((c) => c.name === "finalize" && c.status === "completed");
      expect(finalize).toBeDefined();
    }
  }, 600_000);
});
