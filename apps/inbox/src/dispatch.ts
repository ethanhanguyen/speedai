// Task dispatch for the inbox app: routes each runtime task to the workflow its
// intake declared, then records the run-history projection as a checkpointed
// step. Unknown/missing routing fails loudly — tasks are never dropped silently.
import { createLogger, type Settings } from "@speedai/config";
import type { TaskRunner, Workflow } from "@speedai/runtime";
import type { Sql } from "postgres";
import type { InboxConfig } from "./config.ts";
import { buildRunHistory, writeRunHistory } from "./runHistory.ts";

export interface InboxWorkflows {
  triage: Workflow<InboxConfig>;
  digest: Workflow<InboxConfig>;
}

/**
 * Compose the app's TaskRunner: dispatch on the intake-declared workflow name,
 * then write the run-history JSON (built from the audit log) as a final
 * checkpointed step so the write is durable and replay-safe.
 */
export function createInboxRunner(deps: { settings: Settings; sql: Sql; workflows: InboxWorkflows; runHistoryDir: string; replayPageSize: number }): TaskRunner {
  const byName = new Map<string, Workflow<InboxConfig>>([
    ["inbox-triage", deps.workflows.triage],
    ["inbox-digest", deps.workflows.digest],
  ]);

  return async (task, ctx) => {
    const workflowName = task.payload["workflow"];
    if (typeof workflowName !== "string" || workflowName.length === 0) {
      throw new Error(`inbox: task ${task.taskId} has no "workflow" in its payload — intake must declare which workflow owns the task`);
    }
    const workflow = byName.get(workflowName);
    if (workflow === undefined) {
      throw new Error(`inbox: no workflow named "${workflowName}" — known workflows: ${[...byName.keys()].join(", ")}`);
    }

    const log = createLogger(deps.settings, { workspaceId: task.workspaceId, taskId: task.taskId, runId: task.runId });
    log.info({ workflow: workflowName, trigger: task.trigger }, "inbox: dispatching task to workflow");

    await workflow.runner(task, ctx);

    // Run history is a projection of the log, written as a durable step so a
    // resumed run rewrites the same file instead of losing the artifact.
    await ctx.step("run-history", async () => {
      const history = await buildRunHistory(deps.sql, { workspaceId: task.workspaceId, taskId: task.taskId, workflow: workflowName, pageSize: deps.replayPageSize });
      const path = await writeRunHistory(deps.runHistoryDir, history);
      log.info({ path }, "inbox: run history written");
      return { path };
    });
  };
}
