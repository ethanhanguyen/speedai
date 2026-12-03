// Test fixture (not shipped): the M3.5 mechanism probe. Parallel DBOS.runStep
// calls with instance-qualified step names ("analyze[doc3]") must survive SIGKILL
// and resume with replay-stable results — this fixture defines the fan-out API
// shape before defineWorkflow v2 is written.
//   --workspace=<id>      workspace to run in
//   --slow-ms=<n>         duration of the slow item's step (the parent SIGKILLs mid-flight)
//   --slow-item=<name>    which fan-out item is slow (default doc3)
//   --enqueue=1           submit a fresh task on this attempt (attempt 1 only)
// Emits JSON marker lines on stdout so the parent test can coordinate the kill:
//   {"marker":"task-created","taskId":...} and {"marker":"fanout-slow-started"}
import { connect } from "@speedai/audit";
import { createLogger, loadSettings } from "@speedai/config";
import { createRuntime, type TaskRunner } from "../src/index.ts";

const args = new Map(process.argv.slice(2).map((a) => {
  const [key, value = ""] = a.replace(/^--/, "").split("=");
  return [key, value];
}));
const workspaceId = args.get("workspace") ?? "ws-fanout-fixture";
const slowMs = Number(args.get("slow-ms") ?? "1000");
const slowItem = args.get("slow-item") ?? "doc3";
const shouldEnqueue = args.get("enqueue") === "1";

// Fast knobs for the fixture; the kill timing comes from the parent, not from here.
const settings = loadSettings({
  env: process.env,
  workspace: {
    runtime: {
      queue: { pollIntervalMs: 20 },
      retry: { maxAttempts: 2, intervalSeconds: 0.01, backoffRate: 1 },
    },
  },
}).settings;

const FANOUT_ITEMS = ["doc1", "doc2", "doc3", "doc4"] as const;

const runner: TaskRunner = async (input, ctx) => {
  await ctx.step("prepare", async () => ({ prepared: true }));
  // Fan-out: every item launches its own checkpointed step with an
  // instance-qualified name. The launch order is the collection order, so DBOS
  // assigns deterministic step ids; a kill at item k must resume with completed
  // items replayed from their checkpoints and only the unfinished re-executing.
  const results = await Promise.all(
    FANOUT_ITEMS.map((item) =>
      ctx.step(`analyze[${item}]`, async () => {
        if (item === slowItem) {
          process.stdout.write(`${JSON.stringify({ marker: "fanout-slow-started", taskId: input.taskId })}\n`);
          await new Promise((resolve) => setTimeout(resolve, slowMs));
        }
        return { item, verdict: "ok" };
      }),
    ),
  );
  await ctx.step("finalize", async () => ({ analyzed: results.length }));
};

async function main(): Promise<void> {
  const log = createLogger(settings, { workspaceId });
  const runtime = createRuntime({ settings, sql: connect(settings.db.url), runner });
  if (shouldEnqueue) {
    const { taskId } = await runtime.intake.submit({ workspaceId, trigger: "manual", title: "Fan-out mechanism task" });
    process.stdout.write(`${JSON.stringify({ marker: "task-created", taskId })}\n`);
  }
  await runtime.start();
  log.info({ workspaceId, slowMs, slowItem, shouldEnqueue }, "fanout worker running");
}

void main().catch((err) => {
  console.error("fanout worker failed:", err);
  process.exitCode = 1;
});
