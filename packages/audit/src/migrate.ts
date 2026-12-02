// Minimal ordered migration runner. Plain SQL files in ./migrations, applied in
// filename order, tracked in audit.migrations. Idempotent: already-applied files
// are skipped. Runs as the migration role (table owner); the app role the writer
// uses has INSERT/SELECT only — see 0001_init.sql.
// Note: audit.migrations is system bookkeeping with no workspace dimension — the
// one deliberate exception to "workspace_id on every table", scoped out of
// check:wiring introspection.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Sql } from "postgres";

const MIGRATIONS = ["0001_init.sql"] as const;

export async function migrate(sql: Sql): Promise<void> {
  await sql`CREATE SCHEMA IF NOT EXISTS audit`;
  await sql`CREATE TABLE IF NOT EXISTS audit.migrations (id text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`;

  const appliedRows = await sql`SELECT id FROM audit.migrations`;
  const applied = new Set(appliedRows.map((row) => String(row.id)));

  for (const id of MIGRATIONS) {
    if (applied.has(id)) {
      continue;
    }
    const text = await readFile(join(import.meta.dirname, "migrations", id), "utf8");
    await sql.begin(async (tx) => {
      await tx.unsafe(text);
      await tx`INSERT INTO audit.migrations (id) VALUES (${id})`;
    });
  }
}
