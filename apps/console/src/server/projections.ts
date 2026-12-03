// The console's server-side projection functions: read the audit log (invariant 2
// — no parallel state), build the view models from console-kit, and never swallow
// an error (invariant 5 — every failure is logged with correlation ids). Route
// handlers are thin wrappers around these; tests drive them directly.
import { auditKnobs, exportEvents, readEvents, type AuditEventRecord, type AuditEventType } from "@speedai/audit";
import { createLogger, type Logger } from "@speedai/config";
import {
  buildApprovalsCard,
  buildCaseView,
  buildDigestView,
  buildQueueCard,
  buildQualityCard,
  buildReplay,
  buildRunList,
  buildSpendCard,
  buildTrace,
  type AuditPageResponse,
  type DecisionBody,
  type RunDetailResponse,
  type SimpleResponse,
} from "@speedai/console-kit";
import type { SubmitDecisionResult } from "@speedai/approval";
import type { ConsoleContext } from "./context.ts";

export class UnknownRunError extends Error {
  constructor(taskId: string) {
    super(`console: no events found for task "${taskId}" in this workspace`);
  }
}

/** Read the workspace's full event stream with keyset paging, bounded by
 * settings.console.maxScanEvents. A truncated scan is logged loudly (invariant 5)
 * — the projections then cover the most recent events only.
 */
async function scanWorkspaceEvents(ctx: ConsoleContext, log: Logger, types?: readonly AuditEventType[]): Promise<AuditEventRecord[]> {
  const knobs = auditKnobs(ctx.settings);
  const events: AuditEventRecord[] = [];
  let afterSeq: number | undefined;
  for (;;) {
    const page = await readEvents(ctx.sql, {
      workspaceId: ctx.workspaceId,
      limit: knobs.replay.pageSize,
      ...(types !== undefined ? { types } : {}),
      ...(afterSeq !== undefined ? { afterSeq } : {}),
    });
    events.push(...page.events);
    if (page.nextSeq === null) {
      return events;
    }
    afterSeq = page.nextSeq;
    if (events.length >= ctx.settings.console.maxScanEvents) {
      log.warn({ scanned: events.length, cap: ctx.settings.console.maxScanEvents }, "projection scan hit the configured cap — views cover the most recent events only");
      return events;
    }
  }
}

/** All simple-mode cards in one projection pass over one scan. */
export async function simpleViews(ctx: ConsoleContext): Promise<SimpleResponse> {
  const log = createLogger(ctx.settings, { workspaceId: ctx.workspaceId });
  const events = await scanWorkspaceEvents(ctx, log);
  const views: SimpleResponse = {
    queue: buildQueueCard(events),
    approvals: buildApprovalsCard(events),
    quality: buildQualityCard(events),
    spend: buildSpendCard(events),
    digest: buildDigestView(events),
  };
  log.info(
    {
      tasks: views.queue.tasks.length,
      pendingApprovals: views.approvals.pending.length,
      digests: views.digest.digests.length,
      scanned: events.length,
    },
    "simple-mode projections built from the audit log",
  );
  return views;
}

/** Power-mode run list. */
export async function runList(ctx: ConsoleContext): Promise<ReturnType<typeof buildRunList>> {
  const log = createLogger(ctx.settings, { workspaceId: ctx.workspaceId });
  const events = await scanWorkspaceEvents(ctx, log, ["task.intake", "task.state", "escalation.raised"]);
  const model = buildRunList(events);
  log.info({ runs: model.runs.length, scanned: events.length }, "run list projected from the audit log");
  return model;
}

/** Power-mode case view (M4): runs grouped by the case they attach to. */
export async function caseView(ctx: ConsoleContext): Promise<ReturnType<typeof buildCaseView>> {
  const log = createLogger(ctx.settings, { workspaceId: ctx.workspaceId });
  const events = await scanWorkspaceEvents(ctx, log, ["task.intake", "task.state"]);
  const model = buildCaseView(events);
  log.info({ cases: model.cases.length, scanned: events.length }, "case view projected from the audit log");
  return model;
}

/** One run's trace + replay models from a single task-scoped read. Throws UnknownRunError on an empty stream. */
export async function runDetail(ctx: ConsoleContext, taskId: string): Promise<RunDetailResponse> {
  const log = createLogger(ctx.settings, { workspaceId: ctx.workspaceId, taskId });
  const knobs = auditKnobs(ctx.settings);
  const events: AuditEventRecord[] = [];
  let afterSeq: number | undefined;
  for (;;) {
    const page = await readEvents(ctx.sql, {
      workspaceId: ctx.workspaceId,
      taskId,
      limit: knobs.replay.pageSize,
      ...(afterSeq !== undefined ? { afterSeq } : {}),
    });
    events.push(...page.events);
    if (page.nextSeq === null) {
      break;
    }
    afterSeq = page.nextSeq;
    if (events.length >= ctx.settings.console.maxScanEvents) {
      log.warn({ scanned: events.length, cap: ctx.settings.console.maxScanEvents }, "trace scan hit the configured cap — trace covers the most recent events only");
      break;
    }
  }
  if (events.length === 0) {
    log.warn({}, "trace requested for a task with no events in this workspace");
    throw new UnknownRunError(taskId);
  }
  const model: RunDetailResponse = { trace: buildTrace(taskId, events), replay: buildReplay(events) };
  log.info({ events: events.length }, "run trace + replay projected from the audit log");
  return model;
}

/** One keyset page of the raw log for the audit explorer. */
export async function auditPage(ctx: ConsoleContext, query: { afterSeq?: number | undefined; types?: readonly AuditEventType[] | undefined }): Promise<AuditPageResponse> {
  const log = createLogger(ctx.settings, { workspaceId: ctx.workspaceId });
  const page = await readEvents(ctx.sql, {
    workspaceId: ctx.workspaceId,
    limit: ctx.settings.console.explorerPageSize,
    ...(query.afterSeq !== undefined ? { afterSeq: query.afterSeq } : {}),
    ...(query.types !== undefined ? { types: query.types } : {}),
  });
  log.info({ returned: page.events.length, nextSeq: page.nextSeq }, "audit explorer page read");
  return { entries: buildTrace("workspace-log", page.events).entries, nextSeq: page.nextSeq };
}

/** Submit an owner decision through the approval gateway (channel: console). */
export async function submitDecision(ctx: ConsoleContext, body: DecisionBody): Promise<SubmitDecisionResult> {
  const log = createLogger(ctx.settings, { workspaceId: ctx.workspaceId });
  const result = await ctx.gateway.submitDecision({ ...body, channel: "console" });
  log.info({ approvalId: body.approvalId, decision: body.decision, actor: body.actor, applied: result.applied }, "console decision submitted to the approval gateway");
  return result;
}

/** JSONL export for the requested window; returns the full document text. */
export async function exportJsonl(ctx: ConsoleContext, range: { from?: string | undefined; to?: string | undefined }): Promise<{ text: string; count: number }> {
  const log = createLogger(ctx.settings, { workspaceId: ctx.workspaceId });
  const knobs = auditKnobs(ctx.settings);
  const chunks: string[] = [];
  const count = await exportEvents(ctx.sql, { workspaceId: ctx.workspaceId, chunkSize: knobs.export.chunkSize, ...(range.from !== undefined ? { from: range.from } : {}), ...(range.to !== undefined ? { to: range.to } : {}) }, {
    write(chunk) {
      chunks.push(chunk);
    },
  });
  log.info({ events: count }, "audit export produced");
  return { text: chunks.join(""), count };
}
