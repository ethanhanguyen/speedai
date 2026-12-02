// Audit emission helper (invariant 5): one path for appending runtime events so
// append failures are always logged and rethrown, never swallowed.
import { appendEvents, type AuditEventInput } from "@speedai/audit";
import type { Logger } from "@speedai/config";
import type { Sql } from "postgres";

export async function emitEvent(sql: Sql, batchSize: number, log: Logger, input: AuditEventInput): Promise<void> {
  try {
    await appendEvents(sql, [input], { batchSize });
  } catch (err) {
    log.error({ err, eventType: input.type }, "audit append failed — rethrowing, never swallowed (invariant 5)");
    throw err;
  }
}
