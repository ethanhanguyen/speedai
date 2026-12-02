// Test fixture (not shipped): a killable runtime worker driven by argv.
//   --workspace=<id>   workspace to run in
//   --slow-ms=<n>      duration of the "slow" step (the parent SIGKILLs mid-step)
//   --enqueue=1        submit a fresh task on this attempt (attempt 1 only)
// Emits JSON marker lines on stdout so the parent test can coordinate the kill:
//   {"marker":"task-created","taskId":...} and {"marker":"slow-started"}
// The workflow itself is checkpointed by DBOS: a SIGKILL mid-"slow" must resume
// from the last completed step on the next launch of this same fixture.
import { connect } from "@speedai/audit";
import { createLogger, loadSettings } from "@speedai/config";
import { z } from "zod";
import { createRuntime, type ApprovalDecision, type ApprovalGate, type ApprovalRequest, type TaskRunner, type ToolSpec } from "../src/index.ts";

const args = new Map(process.argv.slice(2).map((a) => {
  const [key, value = ""] = a.replace(/^--/, "").split("=");
  return [key, value];
}));
const workspaceId = args.get("workspace") ?? "ws-kill-fixture";
const slowMs = Number(args.get("slow-ms") ?? "1000");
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

const recordFixture: ToolSpec<{ value: string }, { recorded: true }> = {
  tool: "record-fixture",
  riskLevel: "consequential",
  description: "records a value once (idempotency probe across restarts)",
  inputSchema: z.object({ value: z.string() }),
  execute: async () => ({ recorded: true }),
};

// Test-only gate: the kill fixture's consequential tool is approved synchronously;
// the approval-gateway restart test lives in the inbox app (M2a).
const autoGate: ApprovalGate = {
  decide: async (_request: ApprovalRequest): Promise<ApprovalDecision> => ({ decision: "approve", actor: "kill-fixture" }),
};

const runner: TaskRunner = async (input, ctx) => {
  await ctx.step("prepare", async () => ({ prepared: true }));
  await ctx.step("slow", async () => {
    process.stdout.write(`${JSON.stringify({ marker: "slow-started", taskId: input.taskId })}\n`);
    await new Promise((resolve) => setTimeout(resolve, slowMs));
    return { slow: true };
  });
  await ctx.step("finalize", async () => {
    await ctx.callTool(recordFixture, { value: `done:${input.taskId}` });
    return { finalized: true };
  });
};

async function main(): Promise<void> {
  const log = createLogger(settings, { workspaceId });
  const runtime = createRuntime({ settings, sql: connect(settings.db.url), runner, gate: autoGate });
  if (shouldEnqueue) {
    const { taskId } = await runtime.intake.submit({ workspaceId, trigger: "manual", title: "Kill fixture task" });
    process.stdout.write(`${JSON.stringify({ marker: "task-created", taskId })}\n`);
  }
  await runtime.start();
  log.info({ workspaceId, slowMs, shouldEnqueue }, "killable worker running");
}

void main().catch((err) => {
  console.error("killable worker failed:", err);
  process.exitCode = 1;
});
