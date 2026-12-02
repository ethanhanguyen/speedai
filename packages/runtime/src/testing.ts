// Test-only helper (same pattern as @speedai/audit's testing.ts): a hermetic
// embedded Postgres hosting BOTH stores — the audit/runtime business schema and a
// separate DBOS system database. No Docker required; identical locally and in CI.
// Exposed to runtime tests via relative import; also exported as
// @speedai/runtime/testing for future apps' integration tests.
import { join } from "node:path";
import type { Sql } from "postgres";
import { createAuditTestDb } from "@speedai/audit/testing";
import { runMigrations } from "@speedai/audit";
import { loadSettings, type Settings } from "@speedai/config";
import type { LoadScope } from "@speedai/config";
import { RUNTIME_MIGRATION_FILES } from "./tables.ts";

// Separate database name for the DBOS system store (durable-execution checkpoints)
// — same instance, distinct database, per DBOS convention.
const DBOS_SYSTEM_DB = "speedai_dbos_system";

export interface RuntimeTestDb {
  /** Connection as the restricted app role (what production code uses). */
  appSql: Sql;
  /** Connection as the migration/admin role (table owner). */
  adminSql: Sql;
  /** App-role DSN — the shape settings.db.url carries in production. */
  appUrl: string;
  /** Admin DSN — the shape settings.db.dbosSystemUrl carries (DBOS owns its schema). */
  dbosSystemUrl: string;
  stop(): Promise<void>;
}

export async function createRuntimeTestDb(): Promise<RuntimeTestDb> {
  const auditDb = await createAuditTestDb();
  await auditDb.adminSql.unsafe(`CREATE DATABASE ${DBOS_SYSTEM_DB}`);

  // DBOS needs schema-creating rights on its system database — the migration role's
  // DSN (admin in the embedded cluster) is the shape of dbosSystemUrl in production.
  const dbosSystemUrl = withDatabaseName(auditDb.adminUrl, DBOS_SYSTEM_DB);
  await runMigrations(auditDb.adminSql, {
    schema: "runtime",
    ledgerTable: "migrations",
    dir: join(import.meta.dirname, "migrations"),
    files: RUNTIME_MIGRATION_FILES,
  });

  return {
    appSql: auditDb.appSql,
    adminSql: auditDb.adminSql,
    appUrl: auditDb.appUrl,
    dbosSystemUrl,
    stop: auditDb.stop,
  };
}

function withDatabaseName(dsn: string, database: string): string {
  const url = new URL(dsn);
  url.pathname = `/${database}`;
  return url.toString();
}

/**
 * Poll runtime.tasks until the task reaches the expected status or the deadline
 * passes (actionable timeout error naming the last observed status). Shared by
 * runtime tests and app-level integration runs — one implementation, no copies.
 */
export async function waitForTaskStatus(sql: Sql, taskId: string, status: string, timeoutMs: number, pollIntervalMs = 50): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const rows = await sql`SELECT status FROM runtime.tasks WHERE id = ${taskId}::uuid`;
    const current = String(rows[0]?.status);
    if (current === status) {
      return;
    }
    if (Date.now() > deadline) {
      throw new Error(`task ${taskId} did not reach status "${status}" within ${String(timeoutMs)}ms (last: ${current})`);
    }
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  }
}

/**
 * Settings for a test runtime: DSNs from the embedded cluster, knobs from package
 * defaults unless the caller overrides. DSNs are secrets and may only come from env.
 */
export function testSettings(db: { appUrl: string; dbosSystemUrl: string }, overrides?: Pick<LoadScope, "workspace" | "workflow">): Settings {
  return loadSettings({
    env: {
      SPEEDAI_DATABASE_URL: db.appUrl,
      SPEEDAI_DBOS_SYSTEM_URL: db.dbosSystemUrl,
    },
    // exactOptionalPropertyTypes: pass override layers only when present.
    ...(overrides?.workspace !== undefined ? { workspace: overrides.workspace } : {}),
    ...(overrides?.workflow !== undefined ? { workflow: overrides.workflow } : {}),
  }).settings;
}
