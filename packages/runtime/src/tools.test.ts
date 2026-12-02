// callTool gate-path tests (M2a): the replay-stable approval id, modify-edits
// applied by the runtime (schema-validated), and the loud failure when no gate
// is configured. The full suspend/resume flow is covered by the inbox app's
// restart-resume integration test.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readEvents } from "@speedai/audit";
import { createLogger } from "@speedai/config";
import { z } from "zod";
import { callTool, missingApprovalGate, type ApprovalDecision, type ApprovalRequest, type ToolSpec } from "./tools.ts";
import { approvalIdFor, argsDigest, idempotencyKey } from "./idempotency.ts";
import { createRuntimeTestDb, testSettings, type RuntimeTestDb } from "./testing.ts";
import { runtimeKnobs } from "./knobs.ts";

let db: RuntimeTestDb;
const WS = "ws-tools";
const log = createLogger({ log: { level: "error" } }, { workspaceId: WS });

beforeAll(async () => {
  db = await createRuntimeTestDb();
}, 60_000);

afterAll(async () => {
  await db?.stop();
}, 60_000);

function spec(): ToolSpec<{ message: string }, { sent: boolean; message: string }> {
  return {
    tool: "send-reply",
    riskLevel: "consequential",
    description: "sends a reply",
    inputSchema: z.object({ message: z.string() }),
    execute: async (args) => ({ sent: true, message: args.message }),
    summary: (args) => `send "${args.message}"`,
  };
}

let runCounter = 0;

function deps(gate: { decide(request: ApprovalRequest): Promise<ApprovalDecision> } = { decide: async () => ({ decision: "approve", actor: "test-owner" }) }) {
  const settings = testSettings(db);
  runCounter += 1;
  return {
    sql: db.appSql,
    knobs: runtimeKnobs(settings),
    log,
    gate,
    bindings: { workspaceId: WS, taskId: `task-tools-${String(runCounter)}`, runId: `run_tools-${String(runCounter)}` },
  };
}

describe("callTool approval path (M2a)", () => {
  it("derives a replay-stable approval id from run + tool + args", async () => {
    const d = deps();
    await callTool(d, spec(), { message: "hello" });
    const page = await readEvents(db.appSql, { workspaceId: WS, runId: d.bindings.runId, types: ["approval.request"], limit: 10 });
    const event = page.events.at(-1);
    const approvalId = (event?.payload as { approvalId: string }).approvalId;
    expect(approvalId).toBe(approvalIdFor(d.bindings.runId, "send-reply", argsDigest({ message: "hello" })));
    expect(approvalId).toMatch(/^apr_[0-9a-f]{64}$/);
  });

  it("fails loudly when no gate is configured instead of auto-approving", async () => {
    const d = deps(missingApprovalGate());
    await expect(callTool(d, spec(), { message: "hello" })).rejects.toThrow(/no approval gate is configured/);
    const actions = await readEvents(db.appSql, { workspaceId: WS, runId: d.bindings.runId, types: ["action.executed"], limit: 10 });
    expect(actions.events).toHaveLength(0);
  });

  it("runs a modify decision through the schema-validated edited args", async () => {
    const executed: string[] = [];
    const testSpec = spec();
    testSpec.execute = async (args) => {
      executed.push(args.message);
      return { sent: true, message: args.message };
    };
    const gate = {
      decide: async (): Promise<ApprovalDecision> => ({ decision: "modify", actor: "test-editor", args: { message: "edited text" } }),
    };
    const d = deps(gate);
    await callTool(d, testSpec, { message: "draft text" });
    expect(executed).toEqual(["edited text"]);
    const action = (await readEvents(db.appSql, { workspaceId: WS, runId: d.bindings.runId, types: ["action.executed"], limit: 10 })).events.at(-1);
    expect(action?.payload).toMatchObject({ action: "send-reply", target: argsDigest({ message: "edited text" }) });
    // The edited args got their own idempotency key (what ran is what is keyed).
    const stored = await db.appSql`SELECT idempotency_key FROM runtime.tool_executions WHERE workspace_id = ${WS}`;
    expect(stored.map((row) => String(row.idempotency_key))).toContain(idempotencyKey("send-reply", argsDigest({ message: "edited text" })));
  });

  it("fails the run when modified args do not satisfy the tool schema", async () => {
    const gate = { decide: async (): Promise<ApprovalDecision> => ({ decision: "modify", actor: "test-editor", args: { message: 42 } }) };
    await expect(callTool(deps(gate), spec(), { message: "draft" })).rejects.toThrow(/failed schema validation/);
  });
});
