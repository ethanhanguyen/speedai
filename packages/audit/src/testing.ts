// Test-only helper: hermetic per-suite Postgres via embedded-postgres binaries.
// No Docker required — identical behavior locally and in CI. Runs migrations as the
// admin role, exposes a second connection as the restricted `speedai_app` role so
// tests exercise the real permission boundary.
//
// The app-role password is generated per run and never hardcoded: in production the
// deployer provisions it; here it is a throwaway credential for a throwaway cluster.
import { randomBytes } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import type { Sql } from "postgres";
import { connect, close } from "./connect.ts";
import { migrate } from "./migrate.ts";

export interface AuditTestDb {
  /** Connection as the restricted app role (INSERT/SELECT only on audit tables). */
  appSql: Sql;
  /** Connection as the migration/admin role (owns the tables). */
  adminSql: Sql;
  /** DSN for the app role — shape of what settings.db.url carries in production. */
  appUrl: string;
  /** DSN for the migration/admin role (superuser in the embedded cluster). */
  adminUrl: string;
  stop(): Promise<void>;
}

export async function createAuditTestDb(): Promise<AuditTestDb> {
  const dir = join(tmpdir(), `speedai-audit-${process.pid}-${Date.now()}`);
  mkdirSync(dir, { recursive: true });
  const port = await freePort();
  const appPassword = randomBytes(16).toString("hex");

  const pg = new EmbeddedPostgres({
    databaseDir: dir,
    user: "postgres",
    password: "postgres",
    port,
    authMethod: "scram-sha-256",
    persistent: false,
  });
  await pg.initialise();
  await pg.start();
  await pg.createDatabase("speedai_test");

  const adminUrl = `postgres://postgres:postgres@127.0.0.1:${port}/speedai_test`;
  const adminSql = connect(adminUrl);
  await migrate(adminSql);
  await adminSql.unsafe(`ALTER ROLE speedai_app PASSWORD '${appPassword}'`);

  const appUrl = `postgres://speedai_app:${appPassword}@127.0.0.1:${port}/speedai_test`;
  const appSql = connect(appUrl);

  return {
    adminSql,
    adminUrl,
    appSql,
    appUrl,
    stop: async () => {
      await close(appSql);
      await close(adminSql);
      await pg.stop();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        server.close(() => reject(new Error("audit testing: could not allocate a free port")));
        return;
      }
      const port = address.port;
      server.close(() => resolve(port));
    });
  });
}
