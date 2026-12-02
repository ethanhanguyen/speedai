// Run history (M1c): a JSON projection of one run, built ONLY from the audit log
// (invariant 2 — projections read the log, never re-derive state). The schema
// doubles as the validity gate: a history file is written only if it parses.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { replayRun } from "@speedai/audit";
import type { Sql } from "postgres";
import { z } from "zod";
export const RunHistorySchema = z.object({
  workspaceId: z.string().min(1),
  runId: z.string().min(1),
  taskId: z.string().min(1),
  workflow: z.string().min(1),
  trigger: z.string().min(1),
  title: z.string().min(1),
  occurredAt: z.string().min(1).nullish(),
  /** Last task.state transition visible in the log when the snapshot was taken —
   * the history is written as a step inside the run, before the executor's
   * terminal "completed" transition, so this reads "running" on a healthy run. */
  lastObservedState: z.string().min(1).nullish(),
  completedAt: z.string().min(1).nullish(),
  steps: z.array(
    z.object({
      name: z.string().min(1),
      startedAt: z.string().min(1).nullish(),
      completedAt: z.string().min(1).nullish(),
      failed: z.boolean(),
      result: z.unknown().nullish(),
    }),
  ),
  modelCalls: z.object({
    count: z.number().int().min(0),
    promptTokens: z.number().int().min(0),
    completionTokens: z.number().int().min(0),
    usdCost: z.number().min(0),
  }),
  toolCalls: z.array(
    z.object({
      tool: z.string().min(1),
      riskLevel: z.string().min(1),
      argsDigest: z.string(),
      idempotencyKey: z.string().min(1).nullish(),
    }),
  ),
  actions: z.array(
    z.object({
      action: z.string().min(1),
      target: z.string().min(1),
      approvalId: z.string().min(1).nullish(),
    }),
  ),
  outputs: z.unknown().optional(),
});
export type RunHistory = z.infer<typeof RunHistorySchema>;

interface StepRecord {
  name: string;
  startedAt: string | null;
  completedAt: string | null;
  failed: boolean;
  result: unknown;
}

/**
 * Reconstruct one run's history from its audit log alone: intake, state
 * transitions, checkpoints (with results), model calls, tool calls, actions,
 * and the validated outputs recorded by the "outputs" checkpoint. Replayed by
 * taskId — the only id present on every event, including the intake itself.
 */
export async function buildRunHistory(sql: Sql, query: { workspaceId: string; taskId: string; workflow: string; pageSize: number }): Promise<RunHistory> {
  const steps = new Map<string, StepRecord>();
  const toolCalls: RunHistory["toolCalls"] = [];
  const actions: RunHistory["actions"] = [];
  const modelCalls = { count: 0, promptTokens: 0, completionTokens: 0, usdCost: 0 };

  let trigger = "";
  let title = "";
  let runId: string | null = null;
  let occurredAt: string | null = null;
  let lastObservedState: string | null = null;
  let completedAt: string | null = null;
  let outputs: unknown;

  for await (const event of replayRun(sql, { workspaceId: query.workspaceId, taskId: query.taskId, pageSize: query.pageSize })) {
    if (occurredAt === null) {
      occurredAt = event.occurredAt ?? null;
    }
    if (runId === null && event.runId !== null) {
      runId = event.runId;
    }
    const payload = event.payload as Record<string, unknown>;
    switch (event.type) {
      case "task.intake": {
        trigger = String(payload["trigger"]);
        title = String(payload["title"]);
        break;
      }
      case "task.state": {
        lastObservedState = String(payload["to"]);
        if (lastObservedState === "completed") {
          completedAt = event.occurredAt ?? null;
        }
        break;
      }
      case "step.checkpoint": {
        const stepId = String(payload["stepId"]);
        const record = steps.get(stepId) ?? { name: String(payload["name"]), startedAt: null, completedAt: null, failed: false, result: undefined };
        const status = String(payload["status"]);
        if (status === "started") {
          record.startedAt = event.occurredAt ?? null;
        } else if (status === "completed") {
          record.completedAt = event.occurredAt ?? null;
          record.result = payload["result"];
          if (record.name === "outputs") {
            outputs = payload["result"];
          }
        } else if (status === "failed") {
          record.failed = true;
        }
        steps.set(stepId, record);
        break;
      }
      case "model.call": {
        modelCalls.count += 1;
        modelCalls.promptTokens += Number(payload["promptTokens"] ?? 0);
        modelCalls.completionTokens += Number(payload["completionTokens"] ?? 0);
        modelCalls.usdCost += Number(payload["usdCost"] ?? 0);
        break;
      }
      case "tool.call": {
        toolCalls.push({
          tool: String(payload["tool"]),
          riskLevel: String(payload["riskLevel"]),
          argsDigest: String(payload["argsDigest"]),
          idempotencyKey: (payload["idempotencyKey"] as string | null | undefined) ?? null,
        });
        break;
      }
      case "action.executed": {
        actions.push({
          action: String(payload["action"]),
          target: String(payload["target"]),
          approvalId: (payload["approvalId"] as string | null | undefined) ?? null,
        });
        break;
      }
      default:
        break; // other event types are not part of the run-history projection
    }
  }

  const candidate = {
    workspaceId: query.workspaceId,
    // runId rides every post-claim event; the executor's deterministic scheme is
    // run_<taskId>, used as the fallback when replaying an unclaimed run.
    runId: runId ?? `run_${query.taskId}`,
    taskId: query.taskId,
    workflow: query.workflow,
    trigger,
    title,
    occurredAt,
    lastObservedState,
    completedAt,
    steps: [...steps.values()],
    modelCalls,
    toolCalls,
    actions,
    outputs,
  };
  const parsed = RunHistorySchema.safeParse(candidate);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ");
    throw new Error(`run history for task ${query.taskId} failed schema validation — ${details}`);
  }
  return parsed.data;
}

/**
 * Write the run-history JSON file. Validation happens before the write (the
 * schema is the validity gate); the write is idempotent, so a resumed run
 * re-writing the same history is safe.
 */
export async function writeRunHistory(dir: string, history: RunHistory): Promise<string> {
  await mkdir(dir, { recursive: true });
  const path = join(dir, `${history.runId}.json`);
  await writeFile(path, `${JSON.stringify(history, null, 2)}\n`, "utf8");
  return path;
}
