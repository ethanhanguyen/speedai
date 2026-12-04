// Bootstrap (M4 deploy): run every package's migrations as the migration role
// and emit the default admin/workspace summary. Compose runs this once before
// the worker/console start; the restricted app role never migrates.
import { readFileSync } from "node:fs";
import { connect, migrate, runMigrations } from "@speedai/audit";
import { migrateApproval } from "@speedai/approval";
import { createLogger, loadSettings } from "@speedai/config";
import { migrateMemory } from "@speedai/memory";
import { RUNTIME_MIGRATION_FILES } from "@speedai/runtime";
import { join } from "node:path";

const { settings } = loadSettings();
const log = createLogger(settings, { workspaceId: "bootstrap" });

// The bootstrap role's DSN is the migration/admin DSN; in the compose stack the
// deployer provides it as SPEEDAI_DATABASE_URL on the bootstrap service (the
// superuser of the fresh cluster), while app-role services get their restricted
// DSN. Same split the tests exercise via the embedded cluster.
const adminSql = connect(settings.db.url);

// The audit spine ships its own migration source (one implementation, invariant 2).
await migrate(adminSql);
await runMigrations(adminSql, {
  schema: "runtime",
  ledgerTable: "migrations",
  dir: join(import.meta.dirname, "../packages/runtime/src/migrations"),
  files: RUNTIME_MIGRATION_FILES,
});
await migrateApproval(adminSql);
await migrateMemory(adminSql);

// The scan app ships its schema as a plain SQL file (apps/scan/src/server/migration.sql)
// and neither migrates itself — bootstrap is the only runner, same invariant as above.
await adminSql.unsafe(readFileSync(join(import.meta.dirname, "../apps/scan/src/server/migration.sql"), "utf8"));

log.info({ workspace: settings.console.workspaceId }, "bootstrap complete — all schemas migrated; the default workspace is defined by settings (console.workspaceId), no seed row needed");
process.exit(0);
