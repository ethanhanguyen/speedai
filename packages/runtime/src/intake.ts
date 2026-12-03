// Intake (M1b): normalized task creation from triggers. Triggers call submit();
// the queue row plus the task.intake audit event are written here so the audit log
// reconstructs the task from its first record.
import { randomUUID } from "node:crypto";
import type { AuditEventInput } from "@speedai/audit";
import type { Logger } from "@speedai/config";
import type { Sql } from "postgres";
import { emitEvent } from "./events.ts";
import type { RuntimeKnobs } from "./knobs.ts";

export const TASK_TRIGGERS = ["emailInbound", "webhook", "schedule", "manual"] as const;
export type TaskTrigger = (typeof TASK_TRIGGERS)[number];

/** Lower priority number runs first (dequeued ORDER BY priority ASC). */
export const DEFAULT_TASK_PRIORITY = 0;

export interface TaskInput {
  workspaceId: string;
  trigger: TaskTrigger;
  title: string;
  payload?: Record<string, unknown>;
  priority?: number;
}

export interface IntakeResult {
  taskId: string;
}

export interface TaskIntake {
  submit(input: TaskInput): Promise<IntakeResult>;
}

interface IntakeDeps {
  sql: Sql;
  knobs: RuntimeKnobs;
  log: Logger;
}

async function submitTask(deps: IntakeDeps, input: TaskInput): Promise<IntakeResult> {
  const taskId = randomUUID();
  const priority = input.priority ?? DEFAULT_TASK_PRIORITY;
  const payload = input.payload ?? {};

  await deps.sql`
    INSERT INTO runtime.tasks (id, workspace_id, trigger, title, payload, priority, status)
    VALUES (${taskId}, ${input.workspaceId}, ${input.trigger}, ${input.title}, ${deps.sql.json(payload as never)}, ${priority}, 'queued')
  `;

  const event: AuditEventInput = {
    type: "task.intake",
    workspaceId: input.workspaceId,
    taskId,
    payload: {
      trigger: input.trigger,
      title: input.title,
      // Workflow attribution for the quality sampler/drift monitor (M3): the
      // dispatch convention puts the workflow name in the payload; when present
      // it is copied onto the event so the log alone answers "which workflow".
      ...(typeof payload["workflow"] === "string" && payload["workflow"].length > 0 ? { workflow: payload["workflow"] } : {}),
      // Case entity (M4): an optional caseId in the payload attaches this run to
      // a long-lived engagement — a registry payload field, not a new event type.
      ...(typeof payload["caseId"] === "string" && payload["caseId"].length > 0 ? { caseId: payload["caseId"] } : {}),
    },
  };
  await emitEvent(deps.sql, deps.knobs.audit.batchSize, deps.log, event);

  deps.log.info({ taskId, trigger: input.trigger }, "task intake accepted");
  return { taskId };
}

/**
 * Mock trigger (M1b placeholder): submit() directly. The production email/webhook
 * adapters arrive with packages/connect (M4) behind this same TaskIntake interface.
 */
export class MockTrigger implements TaskIntake {
  private readonly deps: IntakeDeps;

  constructor(deps: IntakeDeps) {
    this.deps = deps;
  }

  submit(input: TaskInput): Promise<IntakeResult> {
    return submitTask(this.deps, input);
  }
}
