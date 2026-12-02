// Ordered migration runner. Plain SQL files, applied in filename order, tracked in a
// per-schema ledger table. Idempotent: already-applied files are skipped. Runs as the
// migration role (table owner); the restricted app role the runtime code uses has
// only the grants each migration explicitly confers.
//
// Generic on purpose (one implementation per concern, invariant 2): audit applies its
// own schema here; later packages (runtime in M1b) call runMigrations with their own
// schema/ledger/directory instead of duplicating this logic.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Sql } from "postgres";

export interface MigrationSource {
  /** Postgres schema the migrations create and the ledger lives in. */
  schema: string;
  /** Ledger table (unqualified); records applied migration ids. */
  ledgerTable: string;
  /** Directory holding the ordered .sql files. */
  dir: string;
  /** Migration ids in application order. */
  files: readonly string[];
}

export async function runMigrations(sql: Sql, source: MigrationSource): Promise<void> {
  const qualifiedLedger = `${source.schema}.${source.ledgerTable}`;
  await sql`CREATE SCHEMA IF NOT EXISTS ${sql(source.schema)}`;
  await sql`CREATE TABLE IF NOT EXISTS ${sql(qualifiedLedger)} (id text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`;

  const appliedRows = await sql`SELECT id FROM ${sql(qualifiedLedger)}`;
  const applied = new Set(appliedRows.map((row) => String(row.id)));

  for (const id of source.files) {
    if (applied.has(id)) {
      continue;
    }
    const text = await readFile(join(source.dir, id), "utf8");
    await sql.begin(async (tx) => {
      await tx.unsafe(text);
      await tx`INSERT INTO ${sql(qualifiedLedger)} (id) VALUES (${id})`;
    });
  }
}

/** Apply this package's own schema (audit, M1a). */
export async function migrate(sql: Sql): Promise<void> {
  await runMigrations(sql, {
    schema: "audit",
    ledgerTable: "migrations",
    dir: join(import.meta.dirname, "migrations"),
    files: ["0001_init.sql"],
  });
}
