// Single source of truth for the audit_events column set.
// The writer inserts these (minus generated ones), the reader maps DB rows through
// them, and check:wiring compares them against live DB introspection — one list,
// three uses, so no column can exist in only one place (invariant 1).
export const GENERATED_EVENT_COLUMNS = ["seq", "event_id"] as const;

/** Record field → DB column, in canonical order. One map, three uses. */
export const EVENT_FIELD_COLUMNS = {
  seq: "seq",
  eventId: "event_id",
  workspaceId: "workspace_id",
  taskId: "task_id",
  runId: "run_id",
  type: "event_type",
  payload: "payload",
  occurredAt: "occurred_at",
} as const;

export type EventField = keyof typeof EVENT_FIELD_COLUMNS;

export const EVENT_COLUMNS: readonly string[] = Object.values(EVENT_FIELD_COLUMNS);
