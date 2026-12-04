// The scan's only durable state: sessions of structural answers. One schema
// (scan), one table — the funnel holds no client content, by design. The SQL is
// stated here (bundled with the app) and mirrored in migration.sql, which
// scripts/bootstrap.ts reads from disk as the admin role (deploy.md invariant:
// apps never migrate). db.test.ts enforces the two never drift apart.
import { drizzle } from "drizzle-orm/postgres-js";
import { pgSchema, boolean, jsonb, text, timestamp } from "drizzle-orm/pg-core";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";

export const SCAN_MIGRATION_SQL = `CREATE SCHEMA IF NOT EXISTS scan;
CREATE TABLE IF NOT EXISTS scan.sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'draft',
  ip_hash text NOT NULL DEFAULT '',
  stage1 jsonb NOT NULL DEFAULT '{}'::jsonb,
  stage2 jsonb NOT NULL DEFAULT '[]'::jsonb,
  consent boolean NOT NULL DEFAULT false,
  email text NOT NULL DEFAULT '',
  document jsonb
);
CREATE INDEX IF NOT EXISTS sessions_ip_hash_idx ON scan.sessions (ip_hash, created_at);

-- Same lock-down pattern as audit/runtime: the restricted app role gets exactly
-- the rights the scan app needs — the migration role keeps ownership.
GRANT USAGE ON SCHEMA scan TO speedai_app;
GRANT SELECT, INSERT, UPDATE ON scan.sessions TO speedai_app;
`;

// pgSchema("scan") is load-bearing: passing "scan.sessions" to pgTable would
// emit the single quoted identifier "scan.sessions" (dot inside the quotes) and
// Postgres would look for a table literally named that in public. The schema
// object is internal — the table carries the qualification.
const scanSchema = pgSchema("scan");

export const scanSessions = scanSchema.table("sessions", {
  id: text("id").primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  status: text("status").notNull().default("draft"),
  ipHash: text("ip_hash").notNull().default(""),
  stage1: jsonb("stage1").notNull(),
  stage2: jsonb("stage2").notNull(),
  consent: boolean("consent").notNull().default(false),
  email: text("email").notNull().default(""),
  document: jsonb("document"),
});

export type ScanSessionRow = typeof scanSessions.$inferSelect;

export type ScanDb = PostgresJsDatabase<Record<string, never>> & { raw: postgres.Sql };

/** Open the scan's typed DB handle. The DSN comes from settings (invariant 3) — never here. */
export function openScanDb(url: string): ScanDb {
  const raw = postgres(url, { max: 5 });
  const db = drizzle(raw) as unknown as ScanDb;
  db.raw = raw;
  return db;
}

/** Run the scan schema migration as the admin role (bootstrap calls this once). */
export async function migrateScan(adminSql: postgres.Sql): Promise<void> {
  await adminSql.unsafe(SCAN_MIGRATION_SQL);
}
