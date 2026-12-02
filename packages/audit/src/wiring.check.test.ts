// The check:wiring gate. `pnpm check:wiring` runs exactly this file.
// Proves: the real registry + real schema are green, a planted orphan event fails,
// a planted never-declared column (schema drift) fails.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkRegistry, checkSchema, runWiringChecks } from "./wiring.ts";
import { EVENT_REGISTRY } from "./registry.ts";
import type { AuditTestDb } from "./testing.ts";
import { createAuditTestDb } from "./testing.ts";

let db: AuditTestDb;

beforeEach(async () => {
  db = await createAuditTestDb();
}, 60_000);

afterEach(async () => {
  await db?.stop();
}, 60_000);

describe("check:wiring", () => {
  it("passes the real registry against the real migrated schema", async () => {
    const errors = await runWiringChecks(db.adminSql);
    expect(errors).toEqual([]);
  }, 60_000);

  it("fails a deliberately-orphaned test event (no consumer)", async () => {
    const orphaned = {
      ...EVENT_REGISTRY,
      "orphaned.test": { producers: ["packages/audit (test)"], consumers: [], surface: "public" },
    };
    const errors = checkRegistry(orphaned);
    const hit = errors.find((e) => e.code === "orphan-event" && e.message.includes("orphaned.test"));
    expect(hit).toBeDefined();
    expect(hit?.message).toMatch(/no consumer/);
  });

  it("fails an event with no producer", async () => {
    const orphaned = {
      ...EVENT_REGISTRY,
      "orphaned.test": { producers: [], consumers: ["apps/console#somewhere"], surface: "public" },
    };
    const errors = checkRegistry(orphaned);
    const hit = errors.find((e) => e.code === "orphan-event" && e.message.includes("orphaned.test"));
    expect(hit).toBeDefined();
    expect(hit?.message).toMatch(/no producer/);
  });

  it("fails an invalid surface flag", async () => {
    const bad = {
      ...EVENT_REGISTRY,
      "task.intake": { ...EVENT_REGISTRY["task.intake"], surface: "sometimes" },
    };
    const errors = checkRegistry(bad);
    expect(errors.find((e) => e.code === "invalid-surface")).toBeDefined();
  });

  it("fails schema drift: an introspected column not declared in EVENT_COLUMNS", async () => {
    await db.adminSql`ALTER TABLE audit.audit_events ADD COLUMN stray_col text`;
    const errors = await checkSchema(db.adminSql);
    const hit = errors.find((e) => e.code === "schema-drift" && e.message.includes("stray_col"));
    expect(hit).toBeDefined();
  }, 60_000);

  it("fails schema drift: a declared column missing from the DB", async () => {
    await db.adminSql`CREATE TABLE audit.audit_events_missing_probe ()`;
    // Simulate a missing declared column by pointing the check at a table without it.
    await db.adminSql`ALTER TABLE audit.audit_events RENAME TO audit_events_probe`;
    const errors = await checkSchema(db.adminSql);
    expect(errors.some((e) => e.code === "schema-drift")).toBe(true);
    await db.adminSql`ALTER TABLE audit.audit_events_probe RENAME TO audit_events`;
    await db.adminSql`DROP TABLE IF EXISTS audit.audit_events_missing_probe`;
  }, 60_000);
});
