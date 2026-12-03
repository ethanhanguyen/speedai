// Durable executor (M1b): DBOS-backed runs with checkpointed steps, config-driven
// retry & escalation, and a self-managed queue for per-workspace concurrency.
//
// Durability rules this file enforces:
// - Every side effect (audit event, DB status update, owner notification) happens
//   inside a DBOS step, so recovery replays completed steps from their checkpoints
//   and never re-emits or re-writes them. Interrupted steps re-execute at-least-once.
// - All task.state transitions are emitted from inside the workflow, so a crash
//   between the host's claim and the workflow start is repaired by reconciliation,
//   never lost.
// - runId is assigned atomically at claim time (`run_<task id>`) and travels inside
//   the checkpointed workflow input, so a recovered run keeps its identity.
import { join } from "node:path";
import { DBOS, type StepReservation } from "@dbos-inc/dbos-sdk";
import { runMigrations, type AuditEventInput } from "@speedai/audit";
import { createLogger, type Logger, type Settings } from "@speedai/config";
import type { RoutingPolicyName } from "@speedai/routing";
import type { LanguageModelV4 } from "@ai-sdk/provider";
import type { Sql } from "postgres";
import { toJSONSchema, type ZodType } from "zod";
import { createAgentFacade, type AgentFacade } from "./agent.ts";
import { emitEvent } from "./events.ts";
import { argsDigest, approvalIdFor } from "./idempotency.ts";
import { MockTrigger, type TaskIntake } from "./intake.ts";
import { runtimeKnobs, type RuntimeKnobs } from "./knobs.ts";
import { claimQueuedTasks, type QueuedTask } from "./queue.ts";
import { RUNTIME_MIGRATION_FILES } from "./tables.ts";
import { missingApprovalGate, callTool, type ApprovalGate, type ToolSpec } from "./tools.ts";

// ---------------------------------------------------------------- escalation --

export interface OwnerNotice {
  workspaceId: string;
  taskId: string;
  runId: string;
  reason: string;
  /** The configured retry budget that was exhausted. */
  attempt: number;
}

export interface OwnerNotifier {
  /** Delivery lands in M2a; implementations report the channels they reached. */
  notify(notice: OwnerNotice): Promise<{ channels: string[] }>;
}

/** M1b placeholder: logs the notice loudly (invariant 5 — no silence); M2a delivers. */
export function loggingOwnerNotifier(log: Logger): OwnerNotifier {
  return {
    async notify(notice) {
      log.error({ notice }, "owner notification (delivery lands in M2a — logging channel only)");
      return { channels: ["log"] };
    },
  };
}

// ------------------------------------------------------------------ context --

export interface TaskPayloadView {
  workspaceId: string;
  taskId: string;
  runId: string;
  trigger: QueuedTask["trigger"];
  title: string;
  payload: Record<string, unknown>;
}

export interface TaskContext {
  readonly workspaceId: string;
  readonly taskId: string;
  readonly runId: string;
  /**
   * Checkpointed step: the boundary persists via DBOS and step.checkpoint
   * started/completed/failed events are emitted from inside the checkpoint
   * (replay-safe). Retries come from config; exhaustion escalates (audit event +
   * owner notification) before rethrowing.
   */
  step<T>(name: string, fn: () => Promise<T>): Promise<T>;
  /**
   * Fan-out (M3.5): every item runs as its own checkpointed step with an
   * instance-qualified name `name[index]`. Step ids are RESERVED up front in item
   * order (DBOS.reserveStep) so the pool's timing can never reorder the workflow
   * history; the pool caps parallelism at settings.runtime.fanOut.maxConcurrency
   * (invariant 3 — never inline). A killed run resumes with completed items
   * replayed from their checkpoints and only unfinished items re-executing.
   */
  stepAll<T, R>(name: string, items: readonly T[], fn: (item: T, index: number) => Promise<R>): Promise<R[]>;
  /**
   * askHuman (M3.5): parks the run in a waiting step until a human answers the
   * question (or the SLA chain exhausts). The answer is validated against the
   * schema inside the checkpoint; a bad answer fails the run loudly. The SAME
   * persistent queue, SLA chain, delivery channels, and decision audit as any
   * approval — one queue, one delivery path (invariant 2).
   */
  ask<T>(options: { name: string; question: string; schema: ZodType<T> }): Promise<T>;
  /** Audited tool call with approval gating and idempotency for consequential tools. */
  callTool<TArgs, TOut>(spec: ToolSpec<TArgs, TOut>, args: unknown): Promise<TOut>;
  /** Agent facade bound to this task's audit context. */
  agent(options: { instructions?: string; tools?: readonly ToolSpec[]; policy?: RoutingPolicyName; confidence?: number }): AgentFacade;
}

export type TaskRunner = (input: TaskPayloadView, ctx: TaskContext) => Promise<void>;

// ----------------------------------------------------------------- executor --

export interface RuntimeOptions {
  settings: Settings;
  /** App-role connection: queue rows + audit appends. */
  sql: Sql;
  /** Migration-role connection; migrations run at start() when provided. */
  migrationSql?: Sql;
  /** The work this runtime executes — workflow packs land in M1c/M5 on top of it. */
  runner: TaskRunner;
  notifier?: OwnerNotifier;
  /** The approval gateway (M2a). Absent → consequential tool calls fail loudly (never auto-approved). */
  gate?: ApprovalGate;
  /**
   * Language model instances by id (mock in tests/CI; providers per app). Routing
   * (M3) resolves which id a run uses; a resolved id with no instance fails loudly.
   */
  models?: Record<string, LanguageModelV4>;
  /**
   * Budget gate (M3, structural — no routing import): workspaces over their hard
   * cap have new runs held until the budget window resets. Absent → no budgeting.
   */
  budgetGate?: { hardCappedWorkspaces(): Promise<readonly string[]> };
  /** Loaded-settings change records → config.changed events at start (invariant 3). */
  configChanges?: readonly { path: string; layer: "workspace" | "workflow"; workspaceId?: string }[];
}

const WORKFLOW_NAME = "runtime.executeTask";
/** Workspace attribution for host-scope events (config.changed) — not a tenant. */
const SYSTEM_WORKSPACE_ID = "system";

function workflowIdFor(taskId: string): string {
  return `task-${taskId}`;
}

export interface Runtime {
  start(): Promise<void>;
  stop(): Promise<void>;
  intake: TaskIntake;
}

export function createRuntime(options: RuntimeOptions): Runtime {
  const { settings, sql } = options;
  const knobs: RuntimeKnobs = runtimeKnobs(settings);
  const hostLog = createLogger(settings, { workspaceId: "runtime-host" });
  const notifier = options.notifier ?? loggingOwnerNotifier(hostLog);
  const gate = options.gate ?? missingApprovalGate();
  const emit = (input: AuditEventInput) => emitEvent(sql, knobs.audit.batchSize, hostLog, input);
  const maxAttempts = knobs.step.maxAttempts;
  const stopping = { value: false };

  // Registered at createRuntime time — DBOS requires registration before launch.
  const taskWorkflow = DBOS.registerWorkflow(async (task: QueuedTask) => {
    const { runId } = task;
    const taskLog = createLogger(settings, { workspaceId: task.workspaceId, taskId: task.id, runId });
    const emitTask = (type: AuditEventInput["type"], payload: unknown) =>
      emitEvent(sql, knobs.audit.batchSize, taskLog, {
        type,
        payload: payload as never,
        workspaceId: task.workspaceId,
        taskId: task.id,
        runId,
      });
    // Set once an escalation path has run for this execution — the outer catch
    // must not escalate twice for the same failure.
    let escalated = false;

    const escalate = async (stepName: string, reason: string): Promise<void> => {
      escalated = true;
      await DBOS.runStep(
        async () => {
          const delivery = await notifier.notify({ workspaceId: task.workspaceId, taskId: task.id, runId, reason, attempt: maxAttempts });
          await emitTask("task.state", { from: "running", to: "escalated", reason });
          await emitTask("escalation.raised", { reason, attempt: maxAttempts, notified: delivery.channels });
          await sql`UPDATE runtime.tasks SET status = 'escalated' WHERE id = ${task.id}::uuid AND status = 'running'`;
        },
        { name: `escalate:${stepName}` },
      );
    };

    const stepFn = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
      try {
        return await DBOS.runStep(
          async () => {
            await emitTask("step.checkpoint", { stepId: name, name, status: "started" });
            try {
              const result = await fn();
              // The result rides the completed checkpoint (JSON-serializable by
              // DBOS contract) so the audit log reconstructs step outputs, not
              // just step order (M1c defineWorkflow / replay completeness).
              await emitTask("step.checkpoint", { stepId: name, name, status: "completed", result: result ?? null });
              return result;
            } catch (err) {
              await emitTask("step.checkpoint", { stepId: name, name, status: "failed" });
              taskLog.error({ err, step: name }, "step attempt failed");
              throw err;
            }
          },
          {
            name: `step:${name}`,
            retriesAllowed: true,
            maxAttempts,
            intervalSeconds: knobs.step.intervalSeconds,
            backoffRate: knobs.step.backoffRate,
          },
        );
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        taskLog.error({ err, step: name }, "step exhausted its retry budget — escalating");
        await escalate(name, reason);
        throw err;
      }
    };

    const ctx: TaskContext = {
      workspaceId: task.workspaceId,
      taskId: task.id,
      runId,
      step: stepFn,
      // Fan-out (M3.5): reservations fix every item's position in the workflow
      // history BEFORE the pool starts, so a kill at item k and the pool's
      // timing-dependent start order can never desync replay. The audit body and
      // retry knobs are identical to stepFn — one checkpointing implementation.
      stepAll: async <T, R>(name: string, items: readonly T[], fn: (item: T, index: number) => Promise<R>): Promise<R[]> => {
        const reservations: StepReservation[] = items.map(() => DBOS.reserveStep());
        const results = new Array<R | undefined>(items.length).fill(undefined);
        let next = 0;
        // A failed item propagates WITHOUT its own escalation: Promise.all rejects
        // and the runner's outer catch escalates the run exactly once. Escalating
        // per item would interleave concurrent runStep ids on the failure path.
        const workerCount = Math.min(knobs.fanOut.maxConcurrency, items.length);
        const workers = Array.from({ length: workerCount }, async () => {
          for (;;) {
            const index = next;
            if (index >= items.length) {
              return;
            }
            next += 1;
            const item = items[index];
            const reservation = reservations[index];
            if (item === undefined || reservation === undefined) {
              throw new Error(`fan-out "${name}": pool raced past the item list at index ${String(index)} — internal invariant violated`);
            }
            const stepName = `${name}[${String(index)}]`;
            try {
              results[index] = await reservation.run(
                async () => {
                  await emitTask("step.checkpoint", { stepId: stepName, name: stepName, status: "started" });
                  try {
                    const result = await fn(item, index);
                    await emitTask("step.checkpoint", { stepId: stepName, name: stepName, status: "completed", result: result ?? null });
                    return result;
                  } catch (err) {
                    await emitTask("step.checkpoint", { stepId: stepName, name: stepName, status: "failed" });
                    taskLog.error({ err, step: stepName }, "fan-out item attempt failed");
                    throw err;
                  }
                },
                {
                  name: `step:${stepName}`,
                  retriesAllowed: true,
                  maxAttempts,
                  intervalSeconds: knobs.step.intervalSeconds,
                  backoffRate: knobs.step.backoffRate,
                },
              );
            } catch (err) {
              taskLog.error({ err, step: stepName }, "fan-out item exhausted its retry budget — failing the fan-out");
              throw err;
            }
          }
        });
        await Promise.all(workers);
        return results as R[];
      },
      // askHuman (M3.5): one waiting checkpoint reusing the M2a approval machinery.
      // The approval id derives from (run, ask name, question digest) so a step
      // replay after a crash resolves to the SAME pending ask — the owner's answer
      // survives the restart (the M2a restart-safe-resume pattern, reused).
      ask: async <T>({ name, question, schema }: { name: string; question: string; schema: ZodType<T> }): Promise<T> => {
        const answerSchema = toJSONSchema(schema, { io: "input" });
        const approvalId = approvalIdFor(runId, `ask:${name}`, argsDigest(question));
        return stepFn(`ask:${name}`, async () => {
          await emitTask("approval.request", {
            approvalId,
            tool: `ask:${name}`,
            summary: question,
            kind: "info",
            question,
            answerSchema,
          });
          const decision = await gate.decide({
            approvalId,
            workspaceId: task.workspaceId,
            taskId: task.id,
            runId,
            tool: `ask:${name}`,
            summary: question,
            kind: "info",
            question,
            answerSchema,
          });
          if (decision.decision !== "answer") {
            taskLog.error({ ask: name, actor: decision.actor, approvalId, decision: decision.decision }, "info request was not answered — an ask cannot proceed on approve/reject");
            throw new Error(`ask "${name}" got decision "${decision.decision}" from ${decision.actor} (approval ${approvalId}) — an info request must be answered to proceed`);
          }
          const parsed = schema.safeParse(decision.answer);
          if (!parsed.success) {
            taskLog.error({ ask: name, actor: decision.actor, approvalId, issues: parsed.error.issues.length }, "ask answer failed schema validation — run cannot proceed");
            throw new Error(`ask "${name}": answer from ${decision.actor} (approval ${approvalId}) failed schema validation — ${parsed.error.message}`);
          }
          taskLog.info({ ask: name, actor: decision.actor, approvalId }, "ask answered — resuming with the answer");
          return parsed.data;
        });
      },
      callTool: (spec, args) =>
        callTool({ sql, knobs, log: taskLog, gate, bindings: { workspaceId: task.workspaceId, taskId: task.id, runId } }, spec, args),
      agent: (agentOptions) =>
        createAgentFacade({
          settings,
          sql,
          knobs,
          gate,
          log: taskLog,
          bindings: { workspaceId: task.workspaceId, taskId: task.id, runId },
          models: options.models ?? {},
          tools: agentOptions.tools ?? [],
          instructions: agentOptions.instructions,
          ...(agentOptions.policy !== undefined ? { policy: agentOptions.policy } : {}),
          ...(agentOptions.confidence !== undefined ? { confidence: agentOptions.confidence } : {}),
        }),
    };

    try {
      await stepFn("begin", async () => {
        await emitTask("task.state", { from: "queued", to: "running", reason: "claimed by worker" });
      });
      await options.runner(
        {
          workspaceId: task.workspaceId,
          taskId: task.id,
          runId,
          trigger: task.trigger,
          title: task.title,
          payload: task.payload,
        },
        ctx,
      );
      await stepFn("complete", async () => {
        await emitTask("task.state", { from: "running", to: "completed", reason: "runner finished" });
        await sql`UPDATE runtime.tasks SET status = 'completed' WHERE id = ${task.id}::uuid AND status = 'running'`;
      });
    } catch (err) {
      if (escalated) {
        throw err;
      }
      const reason = err instanceof Error ? err.message : String(err);
      taskLog.error({ err }, "runner failed outside a checkpointed step — escalating");
      await escalate("runner", reason);
      throw err;
    }
  }, { name: WORKFLOW_NAME, maxRecoveryAttempts: knobs.workflow.maxRecoveryAttempts });

  const dispatchLoop = async (): Promise<void> => {
    // Budget hard caps hold NEW runs for breached workspaces; running runs finish.
    // The capped set is logged only on transition — every poll would be noise.
    let lastCapped: readonly string[] = [];
    while (!stopping.value) {
      let tasks: QueuedTask[] = [];
      let capped: readonly string[] = lastCapped;
      try {
        capped = options.budgetGate !== undefined ? await options.budgetGate.hardCappedWorkspaces() : [];
        if (capped.length > 0 || lastCapped.length > 0) {
          hostLog.info({ capped, previous: lastCapped }, "budget gate: hard-capped workspaces evaluated for this poll");
        }
        lastCapped = capped;
        tasks = await claimQueuedTasks(sql, knobs.queue, { excludeWorkspaces: capped });
      } catch (err) {
        // A shutdown racing a poll surfaces here — log and exit cleanly, never silently.
        if (stopping.value) {
          hostLog.info({ err }, "dispatch poll aborted by shutdown");
          return;
        }
        hostLog.error({ err }, "dispatch poll failed — retrying next interval");
        await sleep(knobs.queue.pollIntervalMs, stopping);
        continue;
      }
      for (const task of tasks) {
        hostLog.info({ taskId: task.id, workspaceId: task.workspaceId, priority: task.priority }, "task claimed — starting durable run");
        try {
          const handle = await DBOS.startWorkflow(taskWorkflow, { workflowID: workflowIdFor(task.id) })(task);
          void handle.getResult().catch((err: unknown) => {
            // The workflow's own status (and its audit trail) already carries the
            // failure; the host logs so the operator also sees it in the worker log.
            hostLog.error({ err, taskId: task.id }, "durable run ended with an error");
          });
        } catch (err) {
          hostLog.error({ err, taskId: task.id }, "failed to start durable run — requeueing for the next poll");
          await sql`UPDATE runtime.tasks SET status = 'queued' WHERE id = ${task.id}::uuid AND status = 'running'`;
        }
      }
      await sleep(knobs.queue.pollIntervalMs, stopping);
    }
  };

  const runtime: Runtime = {
    intake: new MockTrigger({ sql, knobs, log: hostLog }),
    async start() {
      if (options.migrationSql) {
        await runMigrations(options.migrationSql, {
          schema: "runtime",
          ledgerTable: "migrations",
          dir: join(import.meta.dirname, "migrations"),
          files: RUNTIME_MIGRATION_FILES,
        });
      }
      for (const change of options.configChanges ?? []) {
        await emit({
          type: "config.changed",
          workspaceId: change.workspaceId ?? SYSTEM_WORKSPACE_ID,
          payload: { path: change.path, layer: change.layer },
        });
      }
      DBOS.setConfig({
        name: knobs.dbos.appName,
        applicationVersion: knobs.dbos.appVersion,
        systemDatabaseUrl: settings.db.dbosSystemUrl,
        logLevel: settings.log.level,
      });
      await DBOS.launch();
      await reconcileAbandonedTasks(sql, hostLog);
      void dispatchLoop();
      hostLog.info({ workflow: WORKFLOW_NAME }, "runtime started");
    },
    async stop() {
      stopping.value = true;
      await DBOS.shutdown();
      hostLog.info("runtime stopped");
    },
  };
  return runtime;
}

function sleep(ms: number, stopping: { value: boolean }): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    const poll = setInterval(() => {
      if (stopping.value) {
        clearTimeout(timer);
        clearInterval(poll);
        resolve();
      }
    }, POLL_SLICE_MS);
  });
}

/** Granularity of the stop poll inside the dispatch sleep — bounded latency to exit. */
const POLL_SLICE_MS = 50;

/**
 * Startup reconciliation: tasks stuck 'running' whose durable run never started
 * (crash between claim and startWorkflow). Pending workflows are recovered by DBOS
 * itself at launch; errored workflows get their terminal task status written here so
 * no task is silently stranded.
 */
async function reconcileAbandonedTasks(sql: Sql, log: Logger): Promise<void> {
  const stuck = await sql`
    SELECT id FROM runtime.tasks WHERE status = 'running'
  `;
  for (const row of stuck as unknown as { id: string }[]) {
    const taskId = String(row.id);
    const statuses = await DBOS.listWorkflows({ workflowIDs: [workflowIdFor(taskId)] });
    const status = statuses[0]?.status;
    if (status === undefined) {
      log.warn({ taskId }, "reconciliation: claimed task has no durable run — requeueing");
      await sql`UPDATE runtime.tasks SET status = 'queued' WHERE id = ${taskId}::uuid AND status = 'running'`;
      continue;
    }
    if (status === "ERROR" || status === "MAX_RECOVERY_ATTEMPTS_EXCEEDED") {
      log.warn({ taskId, status }, "reconciliation: durable run errored without finishing its escalation — closing it out");
      await sql`UPDATE runtime.tasks SET status = 'escalated' WHERE id = ${taskId}::uuid AND status = 'running'`;
      continue;
    }
    log.debug({ taskId, status }, "reconciliation: durable run exists — DBOS recovery owns it");
  }
}
