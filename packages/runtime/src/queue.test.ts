// Intake + queue claim tests: priority order, FIFO within a priority, per-workspace
// concurrency cap (config), atomic claim, and the task.intake audit event.
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { readEvents } from "@speedai/audit";
import { createLogger } from "@speedai/config";
import type { RuntimeTestDb } from "./testing.ts";
import { createRuntimeTestDb, testSettings } from "./testing.ts";
import { MockTrigger } from "./intake.ts";
import { claimQueuedTasks } from "./queue.ts";
import { runtimeKnobs } from "./knobs.ts";

let db: RuntimeTestDb;
let log = createLogger({ log: { level: "error" } }, { workspaceId: "test" });

beforeAll(async () => {
  db = await createRuntimeTestDb();
  log = createLogger(testSettings(db), { workspaceId: "test" });
}, 60_000);

afterAll(async () => {
  await db?.stop();
}, 60_000);

function intakeFor() {
  const settings = testSettings(db);
  return new MockTrigger({ sql: db.appSql, knobs: runtimeKnobs(settings), log });
}

describe("intake", () => {
  it("writes a queued task row and a task.intake audit event", async () => {
    const intake = intakeFor();
    const { taskId } = await intake.submit({ workspaceId: "ws-intake", trigger: "manual", title: "Test task" });

    const rows = await db.appSql`SELECT status, trigger, title, priority FROM runtime.tasks WHERE id = ${taskId}::uuid`;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "queued", trigger: "manual", title: "Test task", priority: 0 });

    const page = await readEvents(db.appSql, { workspaceId: "ws-intake", types: ["task.intake"], limit: 10 });
    expect(page.events).toHaveLength(1);
    expect(page.events[0]).toMatchObject({ taskId, payload: { trigger: "manual", title: "Test task" } });
  });

  it("defaults priority to zero when omitted", async () => {
    const intake = intakeFor();
    const { taskId } = await intake.submit({ workspaceId: "ws-intake", trigger: "webhook", title: "Default priority" });
    const rows = await db.appSql`SELECT priority FROM runtime.tasks WHERE id = ${taskId}::uuid`;
    expect(Number(rows[0]?.priority)).toBe(0);
  });
});

describe("claimQueuedTasks", () => {
  it("claims in priority order, FIFO within a priority", async () => {
    const intake = intakeFor();
    await intake.submit({ workspaceId: "ws-order", trigger: "manual", title: "normal-1", priority: 5 });
    await intake.submit({ workspaceId: "ws-order", trigger: "manual", title: "urgent-1", priority: 1 });
    await intake.submit({ workspaceId: "ws-order", trigger: "manual", title: "normal-2", priority: 5 });

    const claimed = await claimQueuedTasks(db.appSql, { maxBatchSize: 10, perWorkspaceConcurrency: 10 });
    const order = claimed.filter((t) => t.workspaceId === "ws-order").map((t) => t.title);
    expect(order).toEqual(["urgent-1", "normal-1", "normal-2"]);
  });

  it("enforces the per-workspace concurrency cap but leaves other workspaces free", async () => {
    const intake = intakeFor();
    for (const title of ["a", "b", "c"]) {
      await intake.submit({ workspaceId: "ws-cap", trigger: "manual", title });
    }
    await intake.submit({ workspaceId: "ws-cap-other", trigger: "manual", title: "other" });

    const claimed = await claimQueuedTasks(db.appSql, { maxBatchSize: 10, perWorkspaceConcurrency: 2 });
    const capTitles = claimed.filter((t) => t.workspaceId === "ws-cap").map((t) => t.title);
    expect(capTitles).toHaveLength(2);
    expect(claimed.some((t) => t.workspaceId === "ws-cap-other")).toBe(true);
  });

  it("counts already-running tasks toward the workspace cap", async () => {
    const intake = intakeFor();
    await intake.submit({ workspaceId: "ws-running", trigger: "manual", title: "already-running" });
    await claimQueuedTasks(db.appSql, { maxBatchSize: 10, perWorkspaceConcurrency: 2 }); // claims it → running
    await intake.submit({ workspaceId: "ws-running", trigger: "manual", title: "queued-1" });
    await intake.submit({ workspaceId: "ws-running", trigger: "manual", title: "queued-2" });

    const claimed = await claimQueuedTasks(db.appSql, { maxBatchSize: 10, perWorkspaceConcurrency: 2 });
    expect(claimed.filter((t) => t.workspaceId === "ws-running")).toHaveLength(1);
  });

  it("the budget gate (M3) holds new runs for hard-capped workspaces — others claim normally", async () => {
    const intake = intakeFor();
    await intake.submit({ workspaceId: "ws-capped", trigger: "manual", title: "held" });
    await intake.submit({ workspaceId: "ws-open", trigger: "manual", title: "flows" });

    const claimed = await claimQueuedTasks(db.appSql, { maxBatchSize: 10, perWorkspaceConcurrency: 5 }, { excludeWorkspaces: ["ws-capped"] });
    expect(claimed.filter((t) => t.workspaceId === "ws-capped")).toHaveLength(0);
    expect(claimed.filter((t) => t.workspaceId === "ws-open")).toHaveLength(1);

    // Window reset: the same claim without exclusions picks the held task up.
    const afterReset = await claimQueuedTasks(db.appSql, { maxBatchSize: 10, perWorkspaceConcurrency: 5 });
    expect(afterReset.filter((t) => t.workspaceId === "ws-capped")).toHaveLength(1);
  });

  it("claims atomically: a second claim over the same rows returns nothing", async () => {
    const intake = intakeFor();
    await intake.submit({ workspaceId: "ws-atomic", trigger: "manual", title: "once" });

    const first = await claimQueuedTasks(db.appSql, { maxBatchSize: 10, perWorkspaceConcurrency: 5 });
    expect(first.filter((t) => t.workspaceId === "ws-atomic")).toHaveLength(1);
    const second = await claimQueuedTasks(db.appSql, { maxBatchSize: 10, perWorkspaceConcurrency: 5 });
    expect(second.filter((t) => t.workspaceId === "ws-atomic")).toHaveLength(0);
  });
});
