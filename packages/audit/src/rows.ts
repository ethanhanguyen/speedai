// Shared DB-row → typed-record mapping for audit events.
// Reads use SELECT *; this module maps DB columns to record fields via the single
// EVENT_FIELD_COLUMNS source, so reader and export stay in sync with the schema
// without duplicating column names.
import { EVENT_FIELD_COLUMNS } from "./columns.ts";
import { parseEventRecord, type AuditEventRecord } from "./registry.ts";

export function normalizeEventRow(row: Record<string, unknown>): AuditEventRecord {
  const seq = row[EVENT_FIELD_COLUMNS.seq];
  const eventId = row[EVENT_FIELD_COLUMNS.eventId];
  const workspaceId = row[EVENT_FIELD_COLUMNS.workspaceId];
  const taskId = row[EVENT_FIELD_COLUMNS.taskId];
  const runId = row[EVENT_FIELD_COLUMNS.runId];
  const type = row[EVENT_FIELD_COLUMNS.type];
  const payload = row[EVENT_FIELD_COLUMNS.payload];
  const occurredAt = row[EVENT_FIELD_COLUMNS.occurredAt];

  if (seq === undefined || eventId === undefined || workspaceId === undefined || type === undefined || payload === undefined || occurredAt === undefined) {
    throw new Error("audit: event row is missing a required column — schema and EVENT_FIELD_COLUMNS have diverged (invariant 1).");
  }

  return parseEventRecord({
    seq: Number(seq),
    eventId: String(eventId),
    workspaceId: String(workspaceId),
    taskId: taskId === null ? null : String(taskId),
    runId: runId === null ? null : String(runId),
    type: String(type),
    payload,
    occurredAt: new Date(occurredAt as string | Date).toISOString(),
  });
}
