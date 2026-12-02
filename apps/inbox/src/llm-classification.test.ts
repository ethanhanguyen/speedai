// LLM classification path (M1c): enabled via the workflow config layer, the
// classifier calls the agent facade — with the mock model this stays offline and
// free in CI. Rules still run first; only an inconclusive email reaches the model.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readEvents } from "@speedai/audit";
import { MockLanguageModelV4 } from "ai/test";
import type { LanguageModelV4GenerateResult } from "@ai-sdk/provider";
import { createRuntimeTestDb, testSettings, waitForTaskStatus, type RuntimeTestDb } from "@speedai/runtime/testing";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInboxApp, MockEmailAdapter, seedInbox } from "./index.ts";

let db: RuntimeTestDb;
let historyDir: string;

function usage(inputTotal: number, outputTotal: number) {
  return {
    inputTokens: { total: inputTotal, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: outputTotal, text: undefined, reasoning: undefined },
  };
}

function textResult(text: string): LanguageModelV4GenerateResult {
  return {
    content: [{ type: "text", text }],
    finishReason: { unified: "stop", raw: "stop" },
    usage: usage(10, 2),
    warnings: [],
  };
}

beforeAll(async () => {
  db = await createRuntimeTestDb();
  historyDir = await mkdtemp(join(tmpdir(), "inbox-runs-llm-"));
}, 60_000);

afterAll(async () => {
  await db?.stop();
  await rm(historyDir, { recursive: true, force: true });
}, 60_000);

describe("triage with the LLM classifier enabled (mock model)", () => {
  it("routes an inconclusive email through the model and emits model.call", async () => {
    const settings = testSettings(db, {
      workspace: {
        runtime: {
          queue: { pollIntervalMs: 25 },
        },
        workflow: { inbox: { llmClassification: true, runHistoryDir: historyDir } },
      },
    });
    const model = new MockLanguageModelV4({ modelId: "mock-model", doGenerate: textResult("action-needed") });
    const app = createInboxApp({
      settings,
      sql: db.appSql,
      migrationSql: db.adminSql,
      adapter: new MockEmailAdapter(seedInbox()),
      model,
    });
    await app.runtime.start();

    // em-009 is the deliberately inconclusive fixture — only it should reach the model.
    const { taskId } = await app.runtime.intake.submit({
      workspaceId: app.config.workspaceId,
      trigger: "manual",
      title: "email: Quarterly planning thoughts",
      payload: { workflow: "inbox-triage", emailId: "em-009" },
    });
    await waitForTaskStatus(db.appSql, taskId, "completed", 30_000);

    const events = (await readEvents(db.appSql, {
      workspaceId: app.config.workspaceId,
      runId: `run_${taskId}`,
      limit: 100,
    })).events;

    const modelCalls = events.filter((e) => e.type === "model.call");
    expect(modelCalls).toHaveLength(1);
    expect(modelCalls[0]?.payload).toMatchObject({ model: "mock-model", usdCost: 0 });

    const outputsStep = events.find((e) => e.type === "step.checkpoint" && (e.payload as { name?: string }).name === "outputs" && (e.payload as { status?: string }).status === "completed");
    const outputs = (outputsStep?.payload as { result?: { classification?: { label: string; by: string } } }).result;
    expect(outputs?.classification).toEqual({ label: "action-needed", reason: "LLM classifier", by: "llm" });

    await app.runtime.stop();
  }, 120_000);
});
