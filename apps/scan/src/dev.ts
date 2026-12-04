// Dev entry for the scan app: embedded Postgres (same harness the tests use),
// scan schema migrated as the admin role, Next dev server against it — zero
// external services, zero API cost, matching the console's dev posture.
import { spawn } from "node:child_process";
import { join } from "node:path";
import { loadSettings } from "@speedai/config";
import { createRuntimeTestDb } from "@speedai/runtime/testing";
import { migrateScan, openScanDb } from "./server/db.ts";

const NEXT_READY_MARKER = "Ready in";

async function main(): Promise<void> {
  const db = await createRuntimeTestDb();
  await migrateScan(db.adminSql);
  // Prove the schema took before booting the app — a silent migration failure
  // would surface as a confusing 500 at first submit instead.
  const probe = await db.adminSql`SELECT to_regclass('scan.sessions') AS t`;
  console.log(`scan-dev: scan.sessions → ${String((probe[0] as { t: string | null }).t)}`);

  const { settings } = loadSettings({
    env: {
      SPEEDAI_DATABASE_URL: db.appUrl,
      SPEEDAI_DBOS_SYSTEM_URL: db.dbosSystemUrl,
    },
  });
  const store = openScanDb(settings.db.url);
  const count = await store.raw`SELECT count(*)::int AS n FROM scan.sessions`;
  console.log(`scan-dev: ${String((count[0] as { n: number }).n)} existing session(s)`);

  const next = spawn("npx", ["next", "dev", "-p", String(settings.scan.port)], {
    cwd: join(import.meta.dirname, ".."),
    env: {
      ...process.env,
      SPEEDAI_DATABASE_URL: settings.db.url,
      SPEEDAI_DBOS_SYSTEM_URL: settings.db.dbosSystemUrl,
      // Dev signing key for resume tokens: next dev renders routes in separate
      // worker processes, so the no-secret ephemeral key (per-process random)
      // would verify in one worker and fail in another. Production supplies
      // SPEEDAI_SCAN_SECRET via the environment (deploy.md).
      SPEEDAI_SCAN_SECRET: "scan-dev-only-signing-key",
    },
    stdio: ["inherit", "pipe", "pipe"],
  });
  next.stdout.on("data", (chunk: Buffer) => {
    const text = chunk.toString();
    process.stdout.write(text);
    if (text.includes(NEXT_READY_MARKER)) {
      console.log(`\nscan-dev: open http://localhost:${String(settings.scan.port)} — the Ground Truth Review wizard`);
    }
  });
  next.stderr.on("data", (chunk: Buffer) => {
    process.stderr.write(chunk);
  });

  const shutdown = async (): Promise<void> => {
    next.kill("SIGTERM");
    await db.stop();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
  await new Promise<void>(() => {
    // Never resolves — runs until signaled.
  });
}

main().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});
