// Dev entry for the stateless scan app: no database exists, so this is just the
// Next dev server plus a dev signing-key fixture (next dev renders routes in
// separate worker processes — tokens must verify across all of them, so the
// no-secret ephemeral posture is gone; a deployment sets the real key in env).
import { spawn } from "node:child_process";
import { join } from "node:path";
import { loadScanSettings } from "@speedai/config";

const NEXT_READY_MARKER = "Ready in";

async function main(): Promise<void> {
  const { settings } = loadScanSettings({
    env: {
      SPEEDAI_SCAN_SECRET: "scan-dev-only-signing-key",
    },
    workspace: {
      scan: { notifyEmail: "owner@example.test" },
    },
  });

  const next = spawn("npx", ["next", "dev", "-p", String(settings.scan.port)], {
    cwd: join(import.meta.dirname, ".."),
    env: {
      ...process.env,
      SPEEDAI_SCAN_SECRET: "scan-dev-only-signing-key",
      SPEEDAI_WORKSPACE_OVERRIDES: JSON.stringify({ scan: { notifyEmail: "owner@example.test" } }),
    },
    stdio: ["inherit", "pipe", "pipe"],
  });
  next.stdout.on("data", (chunk: Buffer) => {
    const text = chunk.toString();
    process.stdout.write(text);
    if (text.includes(NEXT_READY_MARKER)) {
      // CLI banner (dev entry only) — console.* is reserved out of app code.
      process.stdout.write(`\nscan-dev: open http://localhost:${String(settings.scan.port)}/scan — the Ground Truth Review wizard\n`);
    }
  });
  next.stderr.on("data", (chunk: Buffer) => {
    process.stderr.write(chunk);
  });

  const shutdown = async (): Promise<void> => {
    next.kill("SIGTERM");
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
  await new Promise<void>(() => {
    // Never resolves — runs until signaled.
  });
}

main().catch((err: unknown) => {
  process.stderr.write(`${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
  process.exitCode = 1;
});
