// Daily digest workflow (M1c stub → M2a delivery): aggregates the period's task
// activity from the audit log (never re-derives state — invariant 2) and emits
// digest.emitted through the audited tool path, then hands the digest to the
// delivery channels (console/email/humanlayer per config).
import { readEvents, type AuditEventInput } from "@speedai/audit";
import { createLogger, type Settings } from "@speedai/config";
import { defineWorkflow, emitEvent, scheduleTrigger, type ToolSpec, type Workflow, type WorkflowStep } from "@speedai/runtime";
import type { Delivery } from "@speedai/approval";
import type { Sql } from "postgres";
import { z } from "zod";
import { InboxConfigSchema, type InboxConfig } from "./config.ts";

export const DigestCountsSchema = z.object({
  periodStart: z.iso.datetime({ offset: true }),
  periodEnd: z.iso.datetime({ offset: true }),
  tasksProcessed: z.number().int().min(0),
  completed: z.number().int().min(0),
  escalated: z.number().int().min(0),
});
export type DigestCounts = z.infer<typeof DigestCountsSchema>;

export interface DigestState extends DigestCounts {
  emitted: boolean;
}

type EmitDigestArgs = DigestCounts;

/**
 * The digest emission is a declared workflow tool, so it flows through the same
 * audited tool path as every other action (tool.call event, bindings attached).
 * riskLevel "write": it changes observable state (an event exists) but needs no
 * human approval — the digest is a report, not a side effect on the world.
 */
function createEmitDigestTool(deps: { settings: Settings; sql: Sql; delivery: Delivery }): ToolSpec<EmitDigestArgs, { emitted: true }> {
  return {
    tool: "emit-digest",
    riskLevel: "write",
    description: "emits the daily digest audit event summarizing task activity for the period",
    inputSchema: DigestCountsSchema,
    execute: async (counts, bindings) => {
      const log = createLogger(deps.settings, bindings);
      const input: AuditEventInput = {
        type: "digest.emitted",
        workspaceId: bindings.workspaceId,
        taskId: bindings.taskId,
        runId: bindings.runId,
        payload: counts,
      };
      await emitEvent(deps.sql, deps.settings.audit.insertBatchSize, log, input);
      const sent = await deps.delivery.send({
        kind: "digest",
        workspaceId: bindings.workspaceId,
        periodStart: counts.periodStart,
        periodEnd: counts.periodEnd,
        tasksProcessed: counts.tasksProcessed,
        completed: counts.completed,
        escalated: counts.escalated,
      });
      log.info({ periodStart: counts.periodStart, tasksProcessed: counts.tasksProcessed, delivered: sent.channels }, "digest: event emitted and delivered to owner channels");
      return { emitted: true };
    },
  };
}

export function createDigestWorkflow(deps: { settings: Settings; sql: Sql; config: InboxConfig; delivery: Delivery }): Workflow<InboxConfig> {
  const emitDigest = createEmitDigestTool({ settings: deps.settings, sql: deps.sql, delivery: deps.delivery });
  const msPerHour = 3_600_000;

  const collect: WorkflowStep<DigestState, InboxConfig> = {
    name: "collect",
    run: async ({ task, config: cfg }) => {
      const log = createLogger(deps.settings, task);
      const periodEnd = new Date();
      const periodStart = new Date(periodEnd.getTime() - cfg.digest.lookbackHours * msPerHour);

      // Projection from the log: page through the workspace's events and count
      // within the period. v0 volumes make client-side filtering the right size;
      // the console digest view (M2b) upgrades this to a time-range reader.
      const counters = { tasksProcessed: 0, completed: 0, escalated: 0 };
      let afterSeq: number | undefined;
      for (;;) {
        const page = await readEvents(deps.sql, {
          workspaceId: task.workspaceId,
          limit: deps.settings.audit.replayPageSize,
          afterSeq,
        });
        for (const event of page.events) {
          if (event.occurredAt === undefined || event.occurredAt < periodStart.toISOString() || event.occurredAt >= periodEnd.toISOString()) {
            continue;
          }
          const payload = event.payload as { to?: string };
          if (event.type === "task.intake") {
            // The digest run's own intake is not an email the owner needs counted.
            if (event.taskId !== task.taskId) {
              counters.tasksProcessed += 1;
            }
          } else if (event.type === "task.state" && payload.to === "completed") {
            counters.completed += 1;
          } else if (event.type === "task.state" && payload.to === "escalated") {
            counters.escalated += 1;
          }
        }
        if (page.nextSeq === null) {
          break;
        }
        afterSeq = page.nextSeq;
      }
      log.info(
        { tasksProcessed: counters.tasksProcessed, completed: counters.completed, escalated: counters.escalated, lookbackHours: cfg.digest.lookbackHours },
        "digest: collected period activity from the audit log",
      );
      return { ...counters, periodStart: periodStart.toISOString(), periodEnd: periodEnd.toISOString() };
    },
  };

  const emit: WorkflowStep<DigestState, InboxConfig> = {
    name: "emit-digest",
    run: async ({ ctx, state }) => {
      await ctx.callTool(emitDigest, state);
      return { emitted: true };
    },
  };

  return defineWorkflow<DigestState, InboxConfig>({
    name: "inbox-digest",
    triggers: [scheduleTrigger()],
    tools: [emitDigest],
    steps: [collect, emit],
    outputs: {
      periodStart: z.string(),
      periodEnd: z.string(),
      tasksProcessed: z.number(),
      completed: z.number(),
      escalated: z.number(),
      emitted: z.boolean(),
    },
    quality: {
      graders: [{ name: "digest-completeness", tier: "process" }],
      sampling: deps.config.sampling,
      scenarios: deps.config.scenariosDir,
    },
    config: { schema: InboxConfigSchema, value: deps.config },
  });
}
