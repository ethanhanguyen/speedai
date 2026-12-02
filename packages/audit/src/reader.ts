// Reader + replay. Ordered by (workspace_id, seq) — seq is a monotonic bigint
// assigned at append time, so replay order is total, not timestamp-approximate.
import type { Sql } from "postgres";
import { normalizeEventRow } from "./rows.ts";
import type { AuditEventRecord, AuditEventType } from "./registry.ts";

export interface EventQuery {
  workspaceId: string;
  runId?: string | undefined;
  /** Filter by the owning task — the only id present on EVERY event, including
   * task.intake (runId is assigned later, at claim time). */
  taskId?: string | undefined;
  types?: readonly AuditEventType[] | undefined;
  /** Keyset pagination: only events with seq > afterSeq. */
  afterSeq?: number | undefined;
  /** Page size; pass settings.audit.replayPageSize-derived values. */
  limit: number;
}

export interface EventPage {
  events: AuditEventRecord[];
  /** seq to pass as afterSeq for the next page; null when exhausted. */
  nextSeq: number | null;
}

export async function readEvents(sql: Sql, query: EventQuery): Promise<EventPage> {
  if (!Number.isInteger(query.limit) || query.limit < 1) {
    throw new Error(`audit: readEvents requires a positive integer limit, got ${String(query.limit)}.`);
  }
  const runClause = query.runId !== undefined ? sql` AND run_id = ${query.runId}` : sql``;
  const taskClause = query.taskId !== undefined ? sql` AND task_id = ${query.taskId}` : sql``;
  const typeClause = query.types !== undefined && query.types.length > 0
    ? sql` AND event_type = ANY(${query.types})`
    : sql``;
  const afterClause = query.afterSeq !== undefined ? sql` AND seq > ${query.afterSeq}` : sql``;

  const rows = await sql`
    SELECT *
    FROM audit.audit_events
    WHERE workspace_id = ${query.workspaceId}${runClause}${taskClause}${typeClause}${afterClause}
    ORDER BY seq ASC
    LIMIT ${query.limit}
  `;

  const events = rows.map((row) => normalizeEventRow(row as Record<string, unknown>));
  const last = events.at(-1);
  return {
    events,
    nextSeq: events.length === query.limit && last !== undefined ? last.seq : null,
  };
}

export interface ReplayQuery {
  workspaceId: string;
  /** Replay by task id — task.intake (runId null at intake time) is part of the run. */
  taskId: string;
  /** Page size; pass settings.audit.replayPageSize-derived values. */
  pageSize: number;
}

/**
 * Replay a run end-to-end: async generator streaming every event of the task in
 * append order — intake through terminal state — paging with keyset pagination,
 * never materializing the whole run.
 */
export async function* replayRun(sql: Sql, query: ReplayQuery): AsyncGenerator<AuditEventRecord, void, undefined> {
  let afterSeq: number | undefined;
  for (;;) {
    const page = await readEvents(sql, {
      workspaceId: query.workspaceId,
      taskId: query.taskId,
      limit: query.pageSize,
      afterSeq,
    });
    yield* page.events;
    if (page.nextSeq === null) {
      return;
    }
    afterSeq = page.nextSeq;
  }
}
