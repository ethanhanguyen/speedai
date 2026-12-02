// Test fixture (not shipped): a killable inbox-app worker driven by argv, used by
// the M2a restart-resume approval test.
//   --workspace=<id>   workspace to run in
//   --mail-dir=<dir>   where the outbound approval-request emails are recorded (JSONL)
//   --enqueue=1        submit one action-needed email task (attempt 1 only)
//   --reply=approve|reject   seed the owner's email reply before start (attempt 2)
// Emits JSON marker lines on stdout:
//   {"marker":"task-created","taskId":...}
//   {"marker":"approval-delivered","approvalId":...}
// The workflow parks inside the approval gateway's wait (a DBOS checkpointed
// step); a SIGKILL there must resume on the next launch once the owner's reply
// lands in the approval reply folder.
import { appendFile, mkdir } from "node:fs/promises";
import { connect } from "@speedai/audit";
import { loadSettings } from "@speedai/config";
import { createInboxApp, MockEmailAdapter, type EmailMessage } from "../src/index.ts";

const args = new Map(process.argv.slice(2).map((arg) => {
  const [key, value = ""] = arg.replace(/^--/, "").split("=");
  return [key, value];
}));
const workspaceId = args.get("workspace") ?? "ws-approval-fixture";
const mailDir = args.get("mail-dir") ?? ".";
const shouldEnqueue = args.get("enqueue") === "1";
const reply = args.get("reply");

const SETTINGS_ENV = { SPEEDAI_DATABASE_URL: process.env["SPEEDAI_DATABASE_URL"] ?? "", SPEEDAI_DBOS_SYSTEM_URL: process.env["SPEEDAI_DBOS_SYSTEM_URL"] ?? "" };

const settings = loadSettings({
  env: SETTINGS_ENV,
  workspace: {
    runtime: {
      queue: { pollIntervalMs: 20 },
      retry: { maxAttempts: 2, intervalSeconds: 0.01, backoffRate: 1 },
    },
    approval: {
      pollIntervalMs: 20,
      escalationChain: [{ role: "owner", waitSeconds: 3_600 }],
      roles: { owner: ["owner@acme.test"] },
      enabledChannels: ["console", "email"],
      email: { ownerAddress: "owner@acme.test", replyFolder: "Approvals" },
    },
  },
}).settings;

const inboundEmail: EmailMessage = {
  id: "em-approval",
  from: "client@vendor.example",
  subject: "Please confirm receipt",
  body: "can you confirm you received the shipment",
  receivedAt: "2026-12-01T09:00:00.000Z",
  folder: "INBOX",
};

/** Records every outbound mail as a JSONL line — the test reads it back. */
const fileTransport = {
  async send(message: { to: string; subject: string; body: string }): Promise<void> {
    await mkdir(mailDir, { recursive: true });
    await appendFile(`${mailDir}/outbound.jsonl`, `${JSON.stringify(message)}\n`, "utf8");
  },
};

function marker(payload: Record<string, string>): void {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

async function main(): Promise<void> {
  const adapter = new MockEmailAdapter([inboundEmail]);
  const sql = connect(settings.db.url);

  if (reply !== null && reply !== undefined && reply.length > 0) {
    // The owner's reply is already in the mail: find the pending approval and
    // seed the reply email quoting its id (the email channel's receive path).
    const pending = await sql`SELECT id FROM approval.requests WHERE workspace_id = ${workspaceId} AND status = 'pending' LIMIT 1`;
    const approvalId = String(pending[0]?.id);
    if (approvalId === "undefined") {
      throw new Error(`fixture: no pending approval in workspace ${workspaceId} — nothing to reply to`);
    }
    adapter.add({
      id: "reply-1",
      from: "owner@acme.test",
      subject: `Re: [approval:${approvalId}] send-reply`,
      body: `${reply}\n`,
      receivedAt: "2026-12-01T09:05:00.000Z",
      folder: settings.approval.email?.replyFolder ?? "Approvals",
    });
  }

  const app = createInboxApp({ settings, sql, adapter, approvalMailTransport: fileTransport });
  await app.start();

  if (shouldEnqueue) {
    const { taskId } = await app.runtime.intake.submit({
      workspaceId,
      trigger: "emailInbound",
      title: `email: ${inboundEmail.subject}`,
      payload: { workflow: "inbox-triage", emailId: inboundEmail.id },
    });
    marker({ marker: "task-created", taskId });
  }

  // Signal when the approval request has actually gone out over the email channel.
  const pollDelivered = async (): Promise<void> => {
    for (;;) {
      const rows = await sql`SELECT id, delivered_channels FROM approval.requests WHERE workspace_id = ${workspaceId} AND status = 'pending' LIMIT 1`;
      const channels = (rows[0] as unknown as { delivered_channels?: string[] } | undefined)?.delivered_channels ?? [];
      if (channels.includes("email")) {
        marker({ marker: "approval-delivered", approvalId: String(rows[0] === undefined ? "" : (rows[0] as unknown as { id: string }).id) });
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };
  void pollDelivered();
}

void main().catch((err: unknown) => {
  console.error("approval fixture failed:", err);
  process.exitCode = 1;
});
