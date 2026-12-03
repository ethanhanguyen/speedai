// Dev entry for the console: boots the embedded Postgres + the inbox reference
// app (seeded fixtures, zero API cost) and starts the Next.js dev server against
// the same audit log — the acceptance path "cards render from live projections
// of a running inbox instance", one command.
import { spawn } from "node:child_process";
import { join } from "node:path";
import { loadSettings, WORKSPACE_OVERRIDES_ENV } from "@speedai/config";
import { MockLanguageModelV4 } from "ai/test";
import type { LanguageModelV4GenerateResult } from "@ai-sdk/provider";
import { createInboxApp, MockEmailAdapter, seedInbox } from "@speedai-apps/inbox";

const NEXT_READY_MARKER = "Ready in";

function usage(inputTotal: number, outputTotal: number) {
  return {
    inputTokens: { total: inputTotal, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: outputTotal, text: undefined, reasoning: undefined },
  };
}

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
      approval: {
        enabledChannels: ["console", "email"],
        email: { ownerAddress: "owner@example.test", replyFolder: "Approvals" },
        roles: { owner: ["owner@example.test"] },
      },
      // Workspace-level theme override — the white-label theming path, exercised live.
      console: { theme: { appName: "Acme Operations", primaryColor: "#0e7490" } },
    },
  });

  const app = createInboxApp({
    settings,
    changes,
    sql: db.appSql,
    migrationSql: db.adminSql,
    adapter: new MockEmailAdapter(seedInbox()),
    models: { "mock-model": new MockLanguageModelV4({ modelId: "mock-model", doGenerate: mockClassifierModel() }) },
  });
  await app.start();

  // Seed enough live state to make every simple-mode card meaningful: some runs
  // complete autonomously, the action-needed ones park in the approval queue.
  const taskIds = await app.ingestInbox();
  const settleDeadline = Date.now() + 60_000;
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
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const pending = await db.appSql`SELECT id FROM approval.requests WHERE workspace_id = ${app.config.workspaceId} AND status = 'pending' ORDER BY requested_at`;
  console.log(`console-dev: ${String(taskIds.length)} tasks ingested, ${String(pending.length)} approval(s) pending — open the Approvals card to decide`);

  // The child inherits the host environment (dev bootstrap only — the production
  // server reads its settings via packages/config); DSNs and the workspace
  // override layer are forwarded so the console reads the same log and theme.
  const next = spawn("npx", ["next", "dev", "-p", String(settings.console.port)], {
    cwd: join(import.meta.dirname, ".."),
    env: {
      ...process.env,
      SPEEDAI_DATABASE_URL: settings.db.url,
      SPEEDAI_DBOS_SYSTEM_URL: settings.db.dbosSystemUrl,
      [WORKSPACE_OVERRIDES_ENV]: JSON.stringify({
        approval: {
          enabledChannels: ["console", "email"],
          email: { ownerAddress: "owner@example.test", replyFolder: "Approvals" },
          roles: { owner: ["owner@example.test"] },
        },
        console: { theme: { appName: "Acme Operations", primaryColor: "#0e7490" } },
      }),
    },
    stdio: ["inherit", "pipe", "pipe"],
  });
  next.stdout.on("data", (chunk: Buffer) => {
    const text = chunk.toString();
    process.stdout.write(text);
    if (text.includes(NEXT_READY_MARKER)) {
      console.log(`\nconsole-dev: open http://localhost:${String(settings.console.port)} (simple mode) — /power for the run list, /power/audit for the log`);
    }
  });
  next.stderr.on("data", (chunk: Buffer) => {
    process.stderr.write(chunk);
  });

  const shutdown = async (): Promise<void> => {
    next.kill("SIGTERM");
    await app.stop();
    await db.stop();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
  // Keep the process alive while the dev servers run.
  await new Promise<void>(() => {
    // Never resolves — runs until signaled.
  });
}

main().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});
