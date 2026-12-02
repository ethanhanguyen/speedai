// Append-only writer. There is no update or delete path in this package by design;
// the migration additionally restricts the app role to INSERT/SELECT so even SQL
// typed by hand cannot mutate history (invariant 1 — the spine never rewrites).
import postgres from "postgres";
import type { Sql } from "postgres";
import { GENERATED_EVENT_COLUMNS, EVENT_COLUMNS } from "./columns.ts";
import { parseEventInput, type AuditEventInput } from "./registry.ts";

export interface AppendOptions {
  /** Rows per transaction batch; pass settings.audit.insertBatchSize. */
  batchSize: number;
}

const GENERATED = new Set<string>(GENERATED_EVENT_COLUMNS);
const INSERTABLE_COLUMNS = EVENT_COLUMNS.filter((c) => !GENERATED.has(c));

/**
 * Append events to the log. Validates every event against the registry before any
 * write, then inserts in ordered batches inside transactions (all-or-nothing per batch).
 * At-least-once producers may redeliver — idempotency for consequential effects is
 * the runtime's concern (M1b); this layer only ever inserts.
 */
export async function appendEvents(sql: Sql, events: readonly AuditEventInput[], opts: AppendOptions): Promise<void> {
  if (events.length === 0) {
    return;
  }
  if (!Number.isInteger(opts.batchSize) || opts.batchSize < 1) {
    throw new Error(`audit: appendEvents requires a positive integer batchSize, got ${String(opts.batchSize)} — pass settings.audit.insertBatchSize.`);
  }

  const rows = events.map((event) => {
    const parsed = parseEventInput(event);
    return {
      workspace_id: parsed.workspaceId,
      task_id: parsed.taskId,
      run_id: parsed.runId,
      event_type: parsed.type,
      // Raw object on purpose: postgres.js serializes it into the jsonb column;
      // pre-stringifying would double-encode (jsonb_typeof = string). The payload
      // union degrades to `unknown` (approval.decision.edits); the registry schema
      // has already validated it above, so this cast narrows to the JSON param type.
      payload: parsed.payload as unknown as postgres.JSONValue,
      occurred_at: parsed.occurredAt ?? null,
    };
  });

  for (let start = 0; start < rows.length; start += opts.batchSize) {
    const batch = rows.slice(start, start + opts.batchSize);
    await sql.begin((tx) =>
      batch.map((row) =>
        tx.unsafe(
          // Payload is a validated JSON object; postgres.js serializes objects into
          // jsonb correctly (a pre-stringified STRING would be double-encoded).
          "INSERT INTO audit.audit_events (workspace_id, task_id, run_id, event_type, payload, occurred_at) VALUES ($1, $2, $3, $4, $5::jsonb, COALESCE($6::timestamptz, now()))",
          [row.workspace_id, row.task_id, row.run_id, row.event_type, row.payload, row.occurred_at],
        ),
      ),
    );
  }
}

/** The DB columns this writer is responsible for (used by check:wiring). */
export function writerColumns(): readonly string[] {
  return INSERTABLE_COLUMNS;
}
