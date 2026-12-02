// Runtime side of the check:wiring gate: the runtime tables satisfy invariant 1
// against the live schema (no drift, no uncovered columns), and a planted drift /
// uncovered-column spec fails. The event-registry half lives in packages/audit.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkSchema, type TableSpec } from "@speedai/audit";
import { RUNTIME_TABLE_SPECS } from "./tables.ts";
import { createRuntimeTestDb, type RuntimeTestDb } from "./testing.ts";

let db: RuntimeTestDb;

beforeAll(async () => {
  db = await createRuntimeTestDb();
}, 60_000);

afterAll(async () => {
  await db?.stop();
}, 60_000);

describe("runtime table wiring", () => {
  it("passes the real runtime tables against the live schema", async () => {
    const errors = await checkSchema(db.adminSql, RUNTIME_TABLE_SPECS);
    expect(errors).toEqual([]);
  }, 60_000);

  it("fails schema drift: an introspected column not declared in the spec", async () => {
    await db.adminSql`ALTER TABLE runtime.tasks ADD COLUMN stray_col text`;
    const errors = await checkSchema(db.adminSql, RUNTIME_TABLE_SPECS);
    const hit = errors.find((e) => e.code === "schema-drift" && e.message.includes("runtime.tasks.stray_col"));
    expect(hit).toBeDefined();
    await db.adminSql`ALTER TABLE runtime.tasks DROP COLUMN stray_col`;
  }, 60_000);

  it("fails an uncovered column: a declared column no writer covers", async () => {
    const tasksSpec = RUNTIME_TABLE_SPECS.find((spec) => spec.table === "tasks");
    if (tasksSpec === undefined) {
      throw new Error("runtime.tasks spec missing from RUNTIME_TABLE_SPECS");
    }
    const brokenSpec: TableSpec = {
      schema: tasksSpec.schema,
      table: tasksSpec.table,
      columns: tasksSpec.columns,
      writerColumns: tasksSpec.writerColumns.filter((c) => c !== "priority"),
      ...(tasksSpec.generatedColumns !== undefined ? { generatedColumns: tasksSpec.generatedColumns } : {}),
    };
    const errors = await checkSchema(db.adminSql, [brokenSpec]);
    const hit = errors.find((e) => e.code === "uncovered-column" && e.message.includes("runtime.tasks.priority"));
    expect(hit).toBeDefined();
  });
});
