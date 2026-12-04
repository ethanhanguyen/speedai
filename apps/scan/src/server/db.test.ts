// One implementation, two readers: the bundled SQL constant and the migration
// file bootstrap reads from disk must never drift. This test is the enforcement.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SCAN_MIGRATION_SQL, scanSessions } from "./db.ts";

/** SQL statements only — comment lines are documentation, not schema. */
function statements(sql: string): string[] {
  return sql
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n")
    .split(";")
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0);
}

describe("scan migration parity", () => {
  it("matches apps/scan/src/server/migration.sql statement for statement", () => {
    const onDisk = readFileSync(join(import.meta.dirname, "migration.sql"), "utf8");
    expect(statements(SCAN_MIGRATION_SQL)).toEqual(statements(onDisk));
  });

  it("creates the sessions table with every Drizzle-mapped column", () => {
    // SQL is snake_case, the Drizzle mapping camelCase — both sides checked.
    const columns: [sql: string, drizzle: string][] = [
      ["id", "id"],
      ["created_at", "createdAt"],
      ["updated_at", "updatedAt"],
      ["status", "status"],
      ["ip_hash", "ipHash"],
      ["stage1", "stage1"],
      ["stage2", "stage2"],
      ["consent", "consent"],
      ["email", "email"],
      ["document", "document"],
    ];
    // drizzle also carries an `enableRLS` marker key — presence is what we pin, not count.
    for (const [sql, drizzle] of columns) {
      expect(SCAN_MIGRATION_SQL).toContain(sql);
      expect(Object.keys(scanSessions)).toContain(drizzle);
    }
  });
});
