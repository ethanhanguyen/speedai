// dev entry for the reference app: hermetic local run with zero API cost.
// Boots the embedded Postgres (same harness the tests use), processes the seeded
// inbox end-to-end through the durable runtime, runs the digest, and prints where
// the run-history JSON files landed. Production deployments point db.url at a
// real Postgres and swap the mock adapter for packages/connect (M4).
import { MockLanguageModelV4 } from "ai/test";
import type { LanguageModelV4GenerateResult } from "@ai-sdk/provider";
import { loadSettings } from "@speedai/config";
import { waitForTaskStatus } from "@speedai/runtime/testing";
import { createInboxApp, MockEmailAdapter, seedInbox } from "./index.ts";

const TASK_TIMEOUT_MS = 60_000;
const POLL_INTERVAL_MS = 100;

function usage(inputTotal: number, outputTotal: number) {
  return {
    inputTokens: { total: inputTotal, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: outputTotal, text: undefined, reasoning: undefined },
  };
}

/**
 * Mock model for the dev demo: replies with a valid classification label so the
 * LLM path (when enabled in config) runs offline and free. Wire a real provider
 * model here to exercise live classification.
 */
function mockClassifierModel(): LanguageModelV4GenerateResult {
  return {
    content: [{ type: "text", text: "fyi" }],
    finishReason: { unified: "stop", raw: "stop" },
    usage: usage(10, 2),
    warnings: [],
  };
}

async function main(): Promise<void> {
  const { createRuntimeTestDb } = await import("@speedai/runtime/testing");
  const db = await createRuntimeTestDb();
  const { settings, changes } = loadSettings({
    env: {
      SPEEDAI_DATABASE_URL: db.appUrl,
      SPEEDAI_DBOS_SYSTEM_URL: db.dbosSystemUrl,
    },
  });

  const app = createInboxApp({
    settings,
    changes,
    sql: db.appSql,
    migrationSql: db.adminSql,
    adapter: new MockEmailAdapter(seedInbox()),
    model: new MockLanguageModelV4({ modelId: "mock-model", doGenerate: mockClassifierModel() }),
  });

  await app.runtime.start();
  console.log(`inbox: dev app started (workspace "${app.config.workspaceId}", folder "${app.config.folder}")`);

  const taskIds = await app.ingestInbox();
  for (const taskId of taskIds) {
    await waitForTaskStatus(db.appSql, taskId, "completed", TASK_TIMEOUT_MS, POLL_INTERVAL_MS);
  }
  console.log(`inbox: ${String(taskIds.length)} triage runs completed`);  const digestTaskId = await app.triggerDigest();
  await waitForTaskStatus(db.appSql, digestTaskId, "completed", TASK_TIMEOUT_MS, POLL_INTERVAL_MS);
  console.log("inbox: daily digest emitted (delivery lands in M2a)");
  console.log(`inbox: run history JSON written under "${app.config.runHistoryDir}/"`);

  await app.runtime.stop();
  await db.stop();
}

main().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});
