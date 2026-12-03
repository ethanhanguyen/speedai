// Test fixture (not shipped): a killable worker running a REAL defineWorkflow v2
// graph, driven by argv. Used by the M3.5 branch-and-kill and fan-out idempotency
// gates.
//   --workspace=<id>    workspace to run in
//   --mode=branch|fanout  which graph to run
//   --slow-ms=<n>       duration of the slow step (the parent SIGKILLs mid-flight)
//   --enqueue=1         submit a fresh task on this attempt (attempt 1 only)
// Emits JSON marker lines on stdout:
//   {"marker":"task-created","taskId":...} and {"marker":"work-started"}
// Branch mode: the route's decide reads task.payload.branch; the slow branch step
// is where the kill lands. Fan-out mode: item index 2 is the slow item.
import { connect } from "@speedai/audit";
import { createLogger, loadSettings } from "@speedai/config";
import { z } from "zod";
import { createRuntime, defineWorkflow, fanOut, manualTrigger, route, type Runtime, type TaskRunner } from "../src/index.ts";

const args = new Map(process.argv.slice(2).map((a) => {
  const [key, value = ""] = a.replace(/^--/, "").split("=");
  return [key, value];
}));
const workspaceId = args.get("workspace") ?? "ws-graph-fixture";
const mode = args.get("mode") ?? "branch";
const slowMs = Number(args.get("slow-ms") ?? "1000");
const shouldEnqueue = args.get("enqueue") === "1";

const settings = loadSettings({
  env: process.env,
  workspace: {
    runtime: {
      queue: { pollIntervalMs: 20 },
      retry: { maxAttempts: 2, intervalSeconds: 0.01, backoffRate: 1 },
    },
  },
}).settings;

function marker(payload: Record<string, string>): void {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

const FANOUT_ITEMS = ["doc1", "doc2", "doc3", "doc4"] as const;
const SLOW_INDEX = 2;

interface BranchState {
  taken: string;
  slowResult?: string;
}
interface FanoutState {
  items: string[];
  analyses: string[];
}

const branchWorkflow = defineWorkflow<BranchState, undefined>({
  name: "graph-branch-fixture",
  triggers: [manualTrigger()],
  outputs: { taken: z.string(), slowResult: z.string().optional() },
  quality: { graders: [{ name: "branch-trajectory", tier: "process" }], sampling: { rate: 0, min: 0, window: "24h" }, scenarios: "./scenarios" },
  steps: [
    { name: "prepare", run: async () => ({ taken: "" }) },
    route({
      name: "choose-branch",
      targets: { slow: "slow-branch", fast: "fast-branch" },
      decide: ({ task }) => Promise.resolve(String(task.payload["branch"] ?? "fast") as "slow" | "fast"),
    }),
    {
      name: "slow-branch",
      run: async ({ task }) => {
        marker({ marker: "work-started", taskId: task.taskId });
        await new Promise((resolve) => setTimeout(resolve, slowMs));
        return { slowResult: "slow-done" };
      },
    },
    // Exclusive branches end with a terminator route (null target = leave the
    // graph): fall-through is the only edge for non-route nodes, so each branch
    // must exit explicitly rather than run into the other branch's steps.
    route({ name: "slow-done", targets: { done: null }, decide: async () => "done" }),
    { name: "fast-branch", run: async () => ({}) },
    route({ name: "fast-done", targets: { done: null }, decide: async () => "done" }),
  ],
});

const fanoutWorkflow = defineWorkflow<FanoutState, undefined>({
  name: "graph-fanout-fixture",
  triggers: [manualTrigger()],
  outputs: { items: z.array(z.string()), analyses: z.array(z.string()) },
  quality: { graders: [{ name: "fanout-trajectory", tier: "process" }], sampling: { rate: 0, min: 0, window: "24h" }, scenarios: "./scenarios" },
  steps: [
    { name: "prepare", run: async () => ({ items: [...FANOUT_ITEMS], analyses: [] }) },
    fanOut({
      name: "analyze",
      over: "items",
      into: "analyses",
      item: async ({ item, index, task }) => {
        if (index === SLOW_INDEX) {
          marker({ marker: "work-started", taskId: task.taskId });
          await new Promise((resolve) => setTimeout(resolve, slowMs));
        }
        return `done:${String(item)}`;
      },
    }),
    { name: "finalize", run: async () => ({}) },
  ],
});

const runner: TaskRunner = mode === "fanout" ? fanoutWorkflow.runner : branchWorkflow.runner;

async function main(): Promise<void> {
  const log = createLogger(settings, { workspaceId });
  const runtime: Runtime = createRuntime({ settings, sql: connect(settings.db.url), runner });
  if (shouldEnqueue) {
    const { taskId } = await runtime.intake.submit({
      workspaceId,
      trigger: "manual",
      title: `graph fixture (${mode})`,
      payload: mode === "branch" ? { branch: "slow" } : {},
    });
    marker({ marker: "task-created", taskId });
  }
  await runtime.start();
  log.info({ workspaceId, mode, slowMs, shouldEnqueue }, "graph fixture running");
}

void main().catch((err) => {
  console.error("graph fixture failed:", err);
  process.exitCode = 1;
});
