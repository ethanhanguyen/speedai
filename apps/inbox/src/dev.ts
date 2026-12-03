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
    workspace: {
      // Dev demo: the email channel is live (over the log transport) so the
      // approval round-trip is visible end to end.
      approval: {
        enabledChannels: ["console", "email"],
        email: { ownerAddress: "owner@example.test", replyFolder: "Approvals" },
        roles: { owner: ["owner@example.test"] },
      },
    },
  });
  const adapter = new MockEmailAdapter(seedInbox());

  const app = createInboxApp({
    settings,
    changes,
    sql: db.appSql,
    migrationSql: db.adminSql,
    adapter,
    models: { "mock-model": new MockLanguageModelV4({ modelId: "mock-model", doGenerate: mockClassifierModel() }) },
  });

  await app.start();
  console.log(`inbox: dev app started (workspace "${app.config.workspaceId}", folder "${app.config.folder}")`);

  const taskIds = await app.ingestInbox();
  // Wait until every task is either completed or parked on a pending approval —
  // no task left silently in between (invariant 5).
  const settleDeadline = Date.now() + TASK_TIMEOUT_MS;
  for (;;) {
    const unsettled = await db.appSql`
      SELECT count(*)::int AS n
      FROM runtime.tasks t
      WHERE t.workspace_id = ${app.config.workspaceId} AND t.status <> 'completed'
        AND NOT EXISTS (SELECT 1 FROM approval.requests r WHERE r.task_id = t.id::text AND r.status = 'pending')
    `;
    if (Number((unsettled[0] as unknown as { n: number }).n) === 0 || Date.now() > settleDeadline) {
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
  const pending = await db.appSql`SELECT id, summary FROM approval.requests WHERE workspace_id = ${app.config.workspaceId} AND status = 'pending' ORDER BY requested_at`;
  console.log(`inbox: ${String(pending.length)} approval(s) pending — approving via the email channel (owner reply)`);
  const replyFolder = settings.approval.email?.replyFolder ?? "Approvals";
  pending.forEach((row, index) => {
    adapter.add({
      id: `approval-reply-${String(index)}`,
      from: "owner@example.test",
      subject: `Re: [approval:${String(row.id)}] send-reply`,
      body: "approve\n",
      receivedAt: new Date().toISOString(),
      folder: replyFolder,
    });
  });
  const applied = await app.processApprovalReplies();
  console.log(`inbox: ${String(applied)} approval decision(s) applied via email`);

  for (const taskId of taskIds) {
    await waitForTaskStatus(db.appSql, taskId, "completed", TASK_TIMEOUT_MS, POLL_INTERVAL_MS);
  }
  console.log(`inbox: ${String(taskIds.length)} triage runs completed`);
  const digestTaskId = await app.triggerDigest();
  await waitForTaskStatus(db.appSql, digestTaskId, "completed", TASK_TIMEOUT_MS, POLL_INTERVAL_MS);
  console.log("inbox: daily digest emitted and delivered to owner channels");
  console.log(`inbox: run history JSON written under "${app.config.runHistoryDir}/"`);

  await app.stop();
  await db.stop();
}

main().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});
