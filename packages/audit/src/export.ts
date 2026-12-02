// JSONL export: workspace + time range → newline-delimited events.
// Streams chunk-by-chunk (keyset pagination on seq) — never materializes the
// whole export in memory; chunk size comes from settings.audit.exportChunkSize.
import type { Sql } from "postgres";
import { normalizeEventRow } from "./rows.ts";

export interface ExportQuery {
  workspaceId: string;
  /** Inclusive ISO-8601 lower bound on occurred_at. */
  from?: string | undefined;
  /** Inclusive ISO-8601 upper bound on occurred_at. */
  to?: string | undefined;
  chunkSize: number;
}

export interface JsonlSink {
  write(chunk: string): void | Promise<void>;
}

/** Returns the number of events exported. */
export async function exportEvents(sql: Sql, query: ExportQuery, sink: JsonlSink): Promise<number> {
  if (!Number.isInteger(query.chunkSize) || query.chunkSize < 1) {
    throw new Error(`audit: exportEvents requires a positive integer chunkSize, got ${String(query.chunkSize)} — pass settings.audit.exportChunkSize.`);
  }
  const fromClause = query.from !== undefined ? sql` AND occurred_at >= ${query.from}::timestamptz` : sql``;
  const toClause = query.to !== undefined ? sql` AND occurred_at <= ${query.to}::timestamptz` : sql``;

  let lastSeq = 0;
  let count = 0;
  for (;;) {
    const rows = await sql`
      SELECT *
      FROM audit.audit_events
      WHERE workspace_id = ${query.workspaceId} AND seq > ${lastSeq}${fromClause}${toClause}
      ORDER BY seq ASC
      LIMIT ${query.chunkSize}
    `;
    if (rows.length === 0) {
      return count;
    }
    for (const row of rows) {
      const record = normalizeEventRow(row as Record<string, unknown>);
      await sink.write(`${JSON.stringify(record)}\n`);
      count += 1;
      lastSeq = record.seq;
    }
  }
}
