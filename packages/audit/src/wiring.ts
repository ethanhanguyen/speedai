// check:wiring engine (invariant 1). Two layers:
//  1. Registry consistency (pure): every event has ≥1 producer and ≥1 consumer and a
//     valid surface flag; every canonical type is present.
//  2. Schema agreement (DB): introspected columns of audit.audit_events must match
//     EVENT_COLUMNS exactly — no migration drift, no orphan columns — and every
//     non-generated column must be covered by the writer (the reader selects all
//     declared columns by construction).
import type { Sql } from "postgres";
import { EVENT_COLUMNS, EVENT_FIELD_COLUMNS, GENERATED_EVENT_COLUMNS } from "./columns.ts";
import { EVENT_REGISTRY } from "./registry.ts";
import { writerColumns } from "./writer.ts";

export type WiringErrorCode = "orphan-event" | "invalid-surface" | "schema-drift" | "uncovered-column";

export interface WiringError {
  code: WiringErrorCode;
  message: string;
}

export interface RegistryUnderTest {
  [type: string]: { producers: readonly string[]; consumers: readonly string[]; surface: string };
}

export function checkRegistry(registry: RegistryUnderTest): WiringError[] {
  const errors: WiringError[] = [];

  for (const [type, entry] of Object.entries(registry)) {
    if (entry.producers.length === 0) {
      errors.push({ code: "orphan-event", message: `event "${type}" has no producer — no event without a producer (invariant 1).` });
    }
    if (entry.consumers.length === 0) {
      errors.push({ code: "orphan-event", message: `event "${type}" has no consumer — no event without a consumer (invariant 1).` });
    }
    if (entry.surface !== "public" && entry.surface !== "internal") {
      errors.push({ code: "invalid-surface", message: `event "${type}" has invalid surface "${entry.surface}" — must be "public" or "internal".` });
    }
  }

  // Every canonical event type must be present in the registry under test.
  for (const type of Object.keys(EVENT_REGISTRY)) {
    if (!(type in registry)) {
      errors.push({ code: "orphan-event", message: `canonical event "${type}" is missing from the registry under test.` });
    }
  }

  return errors;
}

export async function checkSchema(sql: Sql): Promise<WiringError[]> {
  const errors: WiringError[] = [];

  const columns = await sql`
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = 'audit' AND table_name = 'audit_events'
    ORDER BY ordinal_position
  `;
  const dbColumns = new Set(columns.map((row) => String(row.column_name)));

  for (const column of EVENT_COLUMNS) {
    if (!dbColumns.has(column)) {
      errors.push({ code: "schema-drift", message: `column "${column}" is declared in EVENT_COLUMNS but missing from audit.audit_events — migration drift.` });
    }
  }
  for (const column of dbColumns) {
    if (!EVENT_COLUMNS.includes(column)) {
      errors.push({ code: "schema-drift", message: `column "${column}" exists in audit.audit_events but is not declared in EVENT_COLUMNS — no column that is never read or written (invariant 1).` });
    }
  }

  // Writer coverage: every declared, non-generated column must be written by the writer.
  const generated = new Set<string>(GENERATED_EVENT_COLUMNS);
  const written = new Set(writerColumns());
  for (const column of Object.values(EVENT_FIELD_COLUMNS)) {
    if (!generated.has(column) && !written.has(column)) {
      errors.push({ code: "uncovered-column", message: `column "${column}" is neither written by the writer nor DB-generated — no column that is never read or written (invariant 1).` });
    }
  }

  return errors;
}

/** Full check against a live database. Returns all errors; empty = green. */
export async function runWiringChecks(sql: Sql, registry: RegistryUnderTest = EVENT_REGISTRY): Promise<WiringError[]> {
  return [...checkRegistry(registry), ...(await checkSchema(sql))];
}
