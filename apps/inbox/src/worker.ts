// Production worker entry (M4): the inbox reference app as a long-running
// worker. Settings come from the environment (+ SPEEDAI_WORKSPACE_OVERRIDES);
// the email adapter follows settings.connect.email.provider — "imap" wires the
// production IMAP adapter (imapflow), "mock" serves the seeded fixtures for
// zero-cost dev/demo. Migrations run out-of-band (the bootstrap compose
// service) — the worker connects with the restricted app role only.
import { connect } from "@speedai/audit";
import { createLogger, loadSettings } from "@speedai/config";
import { createImapEmailAdapter, imapflowFactory } from "@speedai/connect";
import { createInboxApp, MockEmailAdapter, seedInbox } from "./index.ts";

const settings = loadSettings().settings;
const log = createLogger(settings, { workspaceId: "worker-host" });

function buildAdapter() {
  const email = settings.connect.email;
  if (email.provider === "imap") {
    const imap = email.imap;
    const password = settings.connect.imapPassword;
    if (imap === undefined || password === undefined) {
      // The settings schema already enforces this; defense here keeps the
      // failure at this seam, named, instead of deep inside imapflow.
      throw new Error("worker: the imap provider is selected but settings.connect.email.imap / SPEEDAI_IMAP_PASSWORD are missing");
    }
    return createImapEmailAdapter({ host: imap.host, port: imap.port, secure: imap.secure, user: imap.user, password, clientFactory: imapflowFactory });
  }
  return new MockEmailAdapter(seedInbox());
}

async function main(): Promise<void> {
  const app = createInboxApp({
    settings,
    sql: connect(settings.db.url),
    adapter: buildAdapter(),
    // Migrations are the bootstrap service's job; the worker owns runtime only.
  });
  await app.start();

  const shutdown = (signal: string): void => {
    void app
      .stop()
      .then(() => process.exit(0))
      .catch((err: unknown) => {
        log.error({ err, signal }, "worker shutdown failed");
        process.exit(1);
      });
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

await main();
