// Approval side of the check:wiring gate: the approval tables satisfy invariant 1
// against the live schema (no drift, no uncovered columns), and planted drift /
// uncovered-column specs fail. The event-registry half lives in packages/audit.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkSchema, type TableSpec } from "@speedai/audit";
import { createRuntimeTestDb, type RuntimeTestDb } from "@speedai/runtime/testing";
import { migrateApproval } from "./gateway.ts";
import { APPROVAL_TABLE_SPECS } from "./tables.ts";

let db: RuntimeTestDb;

beforeAll(async () => {
  db = await createRuntimeTestDb();
  await migrateApproval(db.adminSql);
}, 60_000);

afterAll(async () => {
  await db?.stop();
}, 60_000);

describe("approval table wiring", () => {
  it("passes the real approval tables against the live schema", async () => {
    const errors = await checkSchema(db.adminSql, APPROVAL_TABLE_SPECS);
    expect(errors).toEqual([]);
  }, 60_000);

  it("fails schema drift: an introspected column not declared in the spec", async () => {
    await db.adminSql`ALTER TABLE approval.requests ADD COLUMN stray_col text`;
    const errors = await checkSchema(db.adminSql, APPROVAL_TABLE_SPECS);
    const hit = errors.find((e) => e.code === "schema-drift" && e.message.includes("approval.requests.stray_col"));
    expect(hit).toBeDefined();
    await db.adminSql`ALTER TABLE approval.requests DROP COLUMN stray_col`;
  }, 60_000);

  it("fails an uncovered column: a declared column no writer covers", async () => {
    const requestsSpec = APPROVAL_TABLE_SPECS.find((spec) => spec.table === "requests");
    if (requestsSpec === undefined) {
      throw new Error("approval.requests spec missing from APPROVAL_TABLE_SPECS");
    }
    const brokenSpec: TableSpec = {
      schema: requestsSpec.schema,
      table: requestsSpec.table,
      columns: requestsSpec.columns,
      writerColumns: requestsSpec.writerColumns.filter((c) => c !== "chain_index"),
      ...(requestsSpec.generatedColumns !== undefined ? { generatedColumns: requestsSpec.generatedColumns } : {}),
    };
    const errors = await checkSchema(db.adminSql, [brokenSpec]);
    const hit = errors.find((e) => e.code === "uncovered-column" && e.message.includes("approval.requests.chain_index"));
    expect(hit).toBeDefined();
  });
});
