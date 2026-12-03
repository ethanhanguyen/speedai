// Agent facade tests (mock model, zero API cost): model.call events carry tokens and
// config-priced USD; tool calls are audited; consequential tools hit the approval
// gate hook point and run under idempotency keys; unpriced models fail loudly.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readEvents } from "@speedai/audit";
import { MockLanguageModelV4 } from "ai/test";
import type { LanguageModelV4GenerateResult } from "@ai-sdk/provider";
import { createLogger } from "@speedai/config";
import { z } from "zod";
import { createAgentFacade } from "./agent.ts";
import type { ApprovalDecision, ApprovalRequest } from "./tools.ts";
import { createRuntimeTestDb, testSettings, type RuntimeTestDb } from "./testing.ts";
import { runtimeKnobs } from "./knobs.ts";

let db: RuntimeTestDb;
const log = createLogger({ log: { level: "error" } }, { workspaceId: "test" });
const WS = "ws-agent";

/** Test-only synchronous gate: replaces the M1b auto-approve stub with an explicit fake. */
function testGate(decision: ApprovalDecision = { decision: "approve", actor: "test-owner" }) {
  return { decide: async (_request: ApprovalRequest): Promise<ApprovalDecision> => decision };
}

const PRICED = {
  "priced-model": { version: "test-v1", inputUsdPerMTok: 2, outputUsdPerMTok: 8 },
};

// AI SDK v4 model spec: finishReason is { unified, raw }, usage splits input/output
// token counts into subtotals.
function usage(inputTotal: number, outputTotal: number) {
  return {
    inputTokens: { total: inputTotal, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: outputTotal, text: undefined, reasoning: undefined },
  };
}

function textResult(text: string, inputTokens: number, outputTokens: number): LanguageModelV4GenerateResult {
  return {
    content: [{ type: "text", text }],
    finishReason: { unified: "stop", raw: "stop" },
    usage: usage(inputTokens, outputTokens),
    warnings: [],
  };
}

const TOOL_CALL: LanguageModelV4GenerateResult = {
  content: [
    { type: "tool-call", toolCallId: "call-0", toolName: "read-note", input: JSON.stringify({ note: "greeting" }) },
    { type: "tool-call", toolCallId: "call-1", toolName: "send-reply", input: JSON.stringify({ message: "hi" }) },
  ],
  finishReason: { unified: "tool-calls", raw: "tool-calls" },
  usage: usage(10, 5),
  warnings: [],
};

beforeAll(async () => {
  db = await createRuntimeTestDb();
}, 60_000);

afterAll(async () => {
  await db?.stop();
}, 60_000);

let runCounter = 0;

function facade(model: MockLanguageModelV4, gate = testGate(), tools = echoTools()) {
  // Routing owns model selection (M3): point the default policy at the priced
  // test model and supply the instance under that id.
  const settings = testSettings(db, {
    workspace: {
      runtime: { pricing: { models: PRICED } },
      routing: { policies: { default: { modelId: "priced-model" } } },
    },
  });
  runCounter += 1;
  const runId = `run-agent-${runCounter}`;
  return {
    runId,
    facade: createAgentFacade({
      settings,
      sql: db.appSql,
      knobs: runtimeKnobs(settings),
      gate,
      log,
      bindings: { workspaceId: WS, taskId: `task-agent-${runCounter}`, runId },
      models: { "priced-model": model },
      tools,
    }),
  };
}

function echoTools() {
  return [
    {
      tool: "read-note",
      riskLevel: "read",
      description: "reads a note",
      inputSchema: z.object({ note: z.string() }),
      execute: async (args: { note: string }) => ({ echoed: args.note }),
    },
    {
      tool: "send-reply",
      riskLevel: "consequential",
      description: "sends a reply",
      inputSchema: z.object({ message: z.string() }),
      execute: async (args: { message: string }) => {
        executions.push(args.message);
        return { sent: true };
      },
      summary: (args: { message: string }) => `send "${args.message}"`,
    },
  ] as const;
}

const executions: string[] = [];

beforeEach(() => {
  executions.length = 0;
});


describe("agent facade", () => {
  it("emits a model.call event priced from the config price table", async () => {
    const model = new MockLanguageModelV4({ modelId: "priced-model", doGenerate: textResult("hello", 100, 50) });
    const { runId, facade: agent } = facade(model);
    const result = await agent.run("say hello");

    expect(result.text).toBe("hello");
    const page = await readEvents(db.appSql, { workspaceId: WS, types: ["model.call"], runId, limit: 10 });
    const event = page.events.at(-1);
    // (100 input × $2 + 50 output × $8) / 1M tokens = 0.0006 USD
    expect(event?.payload as { model: string }).toEqual({ model: "priced-model", promptTokens: 100, completionTokens: 50, usdCost: 0.0006, policy: "default" });
  });

  it("fails loudly on an unpriced model instead of silently spending", async () => {
    const model = new MockLanguageModelV4({ modelId: "unpriced-model", doGenerate: textResult("hi", 1, 1) });
    const { facade: agent } = facade(model);
    await expect(agent.run("hi")).rejects.toThrow(/no entry for model "unpriced-model"/);
    const page = await readEvents(db.appSql, { workspaceId: WS, types: ["model.call"], limit: 10 });
    expect(page.events.some((e) => (e.payload as { model: string }).model === "unpriced-model")).toBe(false);
  });

  it("fails loudly when routing resolves a model with no supplied instance — never a silent substitution", async () => {
    const settings = testSettings(db, {
      workspace: {
        runtime: { pricing: { models: { ...PRICED, ghost: { version: "v1", inputUsdPerMTok: 1, outputUsdPerMTok: 1 } } } },
        routing: { policies: { default: { modelId: "ghost" } } },
      },
    });
    expect(() =>
      createAgentFacade({
        settings,
        sql: db.appSql,
        knobs: runtimeKnobs(settings),
        gate: testGate(),
        log,
        bindings: { workspaceId: WS, taskId: "task-ghost", runId: "run-ghost" },
        models: {},
        tools: [],
      }),
    ).toThrow(/resolved model "ghost" but no model instance was provided/);
  });

  it("cascade escalates to the strong model below the configured confidence threshold and reports the policy", async () => {
    const settings = testSettings(db, {
      workspace: {
        runtime: { pricing: { models: { ...PRICED, strong: { version: "v1", inputUsdPerMTok: 3, outputUsdPerMTok: 9 } } } },
        routing: {
          policies: {
            default: { modelId: "priced-model" },
            cascade: { cheapModelId: "priced-model", strongModelId: "strong", confidenceThreshold: 0.7 },
          },
        },
      },
    });
    const weak = new MockLanguageModelV4({ modelId: "priced-model", doGenerate: textResult("weak", 1, 1) });
    const strong = new MockLanguageModelV4({ modelId: "strong", doGenerate: textResult("strong", 1, 1) });
    const bindings = { workspaceId: WS, taskId: "task-cascade", runId: "run-cascade" };
    const base = { settings, sql: db.appSql, knobs: runtimeKnobs(settings), gate: testGate(), log, bindings, tools: [] };

    const low = createAgentFacade({ ...base, models: { "priced-model": weak, strong }, policy: "cascade", confidence: 0.2 });
    expect((await low.run("go")).text).toBe("strong");

    const high = createAgentFacade({ ...base, models: { "priced-model": weak, strong }, policy: "cascade", confidence: 0.9 });
    expect((await high.run("go")).text).toBe("weak");

    const page = await readEvents(db.appSql, { workspaceId: WS, types: ["model.call"], runId: bindings.runId, limit: 10 });
    const policies = page.events.map((e) => (e.payload as { policy: string }).policy);
    expect(policies).toEqual(["cascade", "cascade"]);
    const models = page.events.map((e) => (e.payload as { model: string }).model);
    expect(models).toEqual(["strong", "priced-model"]);
  });

  it("audits read tool calls without gating, and consequential calls with gate + action record", async () => {
    const model = new MockLanguageModelV4({
      modelId: "priced-model",
      doGenerate: [TOOL_CALL, textResult("done", 10, 5)],
    });
    const { runId, facade: agent } = facade(model);
    await agent.run("use the tools");

    const types = (await readEvents(db.appSql, { workspaceId: WS, runId, limit: 100 })).events.map((e) => e.type);
    expect(types).toContain("tool.call");
    expect(types).toContain("approval.request");
    expect(types).toContain("action.executed");

    const toolCalls = (await readEvents(db.appSql, { workspaceId: WS, runId, types: ["tool.call"], limit: 100 })).events;
    const read = toolCalls.find((e) => (e.payload as { tool: string }).tool === "read-note");
    expect(read?.payload).toMatchObject({ riskLevel: "read", idempotencyKey: null });

    const consequential = toolCalls.find((e) => (e.payload as { tool: string }).tool === "send-reply");
    expect((consequential?.payload as { riskLevel: string }).riskLevel).toBe("consequential");
    expect((consequential?.payload as { idempotencyKey: string | null }).idempotencyKey).toBeTruthy();

    const action = (await readEvents(db.appSql, { workspaceId: WS, runId, types: ["action.executed"], limit: 10 })).events.at(-1);
    expect(action?.payload).toMatchObject({ action: "send-reply" });
    expect(executions).toEqual(["hi"]);
  });

  it("a rejected consequential tool call throws and executes nothing", async () => {
    const rejectingGate = {
      decide: async (_: ApprovalRequest): Promise<ApprovalDecision> => ({ decision: "reject", actor: "test-owner" }),
    };
    const model = new MockLanguageModelV4({ modelId: "priced-model", doGenerate: TOOL_CALL });
    const { runId, facade: agent } = facade(model, rejectingGate);
    await expect(agent.run("use the tool")).rejects.toThrow(/rejected by test-owner/);
    expect(executions).toEqual([]);
    const actions = await readEvents(db.appSql, { workspaceId: WS, runId, types: ["action.executed"], limit: 10 });
    expect(actions.events).toHaveLength(0);
  });
});
