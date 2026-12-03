// The M3.5 mechanism test — written FIRST; it defines the fan-out API shape.
// Parallel DBOS.runStep calls with instance-qualified step names ("analyze[doc3]")
// must survive SIGKILL mid-fan-out and resume in a fresh process with completed
// items replayed from their checkpoints and only unfinished items re-executing.
// Real child processes: durability must survive process death, not just exceptions.
import { spawn, type ChildProcess } from "node:child_process";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readEvents } from "@speedai/audit";
import { createRuntimeTestDb, type RuntimeTestDb } from "./testing.ts";

let db: RuntimeTestDb;

const FIXTURE = join(import.meta.dirname, "..", "test", "fanout-worker.ts");
const ITERATIONS = 3;
const SLOW_MS_KILLED = 60_000; // attempt 1: killed long before the slow item finishes
const SLOW_MS_RESUME = 10; // attempt 2: the recovered slow item finishes immediately
const TASK_TIMEOUT_MS = 60_000;
const MARKER_POLL_MS = 50;
const FANOUT_ITEMS = ["doc1", "doc2", "doc3", "doc4"] as const;
const SLOW_ITEM = "doc3";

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

beforeAll(async () => {
  db = await createRuntimeTestDb();
}, 120_000);

afterAll(async () => {
  await db?.stop();
}, 120_000);

describe("fan-out mechanism: parallel instance-qualified steps survive SIGKILL", () => {
  it(`completes only unfinished items on resume with replay-stable results, ${String(ITERATIONS)}× zero flakes`, async () => {
    for (let iteration = 0; iteration < ITERATIONS; iteration += 1) {
      const workspaceId = `ws-fanout-${String(iteration)}`;

      // Attempt 1: enqueue + run until the slow item is mid-step, then SIGKILL.
      const first = spawnFixture([`--workspace=${workspaceId}`, `--slow-ms=${String(SLOW_MS_KILLED)}`, `--slow-item=${SLOW_ITEM}`, "--enqueue=1"]);
      const taskId = await waitForMarker(first.collected, "task-created", 30_000);
      await waitForMarker(first.collected, "fanout-slow-started", 30_000);
      first.child.kill("SIGKILL");
      await stopChild(first.child);

      // Attempt 2: fresh process — DBOS recovers the interrupted run at launch.
      const second = spawnFixture([`--workspace=${workspaceId}`, `--slow-ms=${String(SLOW_MS_RESUME)}`, `--slow-item=${SLOW_ITEM}`]);
      const { waitForTaskStatus } = await import("./testing.ts");
      await waitForTaskStatus(db.appSql, taskId, "completed", TASK_TIMEOUT_MS);
      await stopChild(second.child);

      // The audit log alone reconstructs the fan-out: every instance-qualified
      // step name is present with its result.
      const events = (await readEvents(db.appSql, { workspaceId, limit: 300 })).events;
      const checkpoints = events.filter((e) => e.type === "step.checkpoint");
      const payloadOf = (e: (typeof events)[number]) => e.payload as { stepId: string; name: string; status: string; result?: unknown };

      for (const item of FANOUT_ITEMS) {
        const name = `analyze[${item}]`;
        const completed = checkpoints.filter((e) => payloadOf(e).name === name && payloadOf(e).status === "completed");
        // Zero double-execution: a completed checkpoint records the step body's
        // result — replay returns the checkpointed result without re-running the
        // body, so "completed" must appear exactly once across the restart.
        expect(completed, `${name} completed exactly once`).toHaveLength(1);
        const completedEvent = completed[0];
        if (completedEvent === undefined) {
          throw new Error(`${name} has no completed checkpoint`);
        }
        expect(payloadOf(completedEvent).result).toEqual({ item, verdict: "ok" });
      }

      // The killed item re-ran: started before the kill and again after recovery.
      const slowStarted = checkpoints.filter((e) => payloadOf(e).name === `analyze[${SLOW_ITEM}]` && payloadOf(e).status === "started");
      expect(slowStarted.length).toBeGreaterThanOrEqual(2);

      // Interleaved fan-out is still reconstructable: the qualified names, not
      // event ordering, identify each branch.
      const completedNames = new Set(
        checkpoints.filter((e) => payloadOf(e).status === "completed").map((e) => payloadOf(e).name),
      );
      for (const item of FANOUT_ITEMS) {
        expect(completedNames.has(`analyze[${item}]`), `replay reconstructs analyze[${item}]`).toBe(true);
      }

      const finalRow = await db.appSql`SELECT status FROM runtime.tasks WHERE id = ${taskId}::uuid`;
      expect(String(finalRow[0]?.status)).toBe("completed");
    }
  }, 600_000);
});
