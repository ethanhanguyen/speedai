// The inbox reference app (M1c): wires the mock email adapter, the triage and
// digest workflows, and the durable runtime into one deployable unit. Every knob
// comes from the loaded settings — nothing is hardcoded at this layer.
import type { ConfigChange, Settings } from "@speedai/config";
import type { LanguageModelV4 } from "@ai-sdk/provider";
import { createRuntime, type Runtime, type TaskRunner } from "@speedai/runtime";
import type { Sql } from "postgres";
import { loadInboxConfig, type InboxConfig } from "./config.ts";
import { createDigestWorkflow } from "./digest.ts";
import { createInboxRunner } from "./dispatch.ts";
import type { EmailAdapter } from "./email.ts";
import { createTriageWorkflow } from "./triage.ts";

export interface InboxAppOptions {
  settings: Settings;
  /** Loaded-settings change records → config.changed events at start (invariant 3). */
  changes?: readonly ConfigChange[];
  sql: Sql;
  migrationSql?: Sql;
  adapter: EmailAdapter;
  /** Language model for the LLM classification path (mock in CI, provider in dev). */
  model?: LanguageModelV4;
}

export interface InboxApp {
  runtime: Runtime;
  config: InboxConfig;
  /** Submit every message currently in the configured folder as a triage task. */
  ingestInbox(): Promise<string[]>;
  /** Submit one digest run (the schedule trigger owns this in production). */
  triggerDigest(): Promise<string>;
}

export function createInboxApp(options: InboxAppOptions): InboxApp {
  const config = loadInboxConfig(options.settings);
  const { workspaceId, folder, runHistoryDir } = config;

  const triage = createTriageWorkflow({ adapter: options.adapter, settings: options.settings, config });
  const digest = createDigestWorkflow({ settings: options.settings, sql: options.sql, config });

  const runner: TaskRunner = createInboxRunner({
    settings: options.settings,
    sql: options.sql,
    workflows: { triage, digest },
    runHistoryDir,
    replayPageSize: options.settings.audit.replayPageSize,
  });

  const runtime = createRuntime({
    settings: options.settings,
    sql: options.sql,
    ...(options.migrationSql !== undefined ? { migrationSql: options.migrationSql } : {}),
    runner,
    ...(options.model !== undefined ? { model: options.model } : {}),
    ...(options.changes !== undefined ? { configChanges: options.changes } : {}),
  });

  return {
    runtime,
    config,
    async ingestInbox() {
      const messages = await options.adapter.list(folder);
      if (messages.length === 0) {
        return [];
      }
      const taskIds: string[] = [];
      for (const message of messages) {
        const { taskId } = await runtime.intake.submit({
          workspaceId,
          trigger: "emailInbound",
          title: `email: ${message.subject}`,
          payload: { workflow: "inbox-triage", emailId: message.id },
        });
        taskIds.push(taskId);
      }
      return taskIds;
    },
    async triggerDigest() {
      const { taskId } = await runtime.intake.submit({
        workspaceId,
        trigger: "schedule",
        title: "daily digest",
        payload: { workflow: "inbox-digest" },
      });
      return taskId;
    },
  };
}
