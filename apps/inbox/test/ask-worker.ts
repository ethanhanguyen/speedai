// Test fixture (not shipped): a killable inbox-app worker used by the M3.5
// askHuman restart-resume gate.
//   --workspace=<id>    workspace to run in
//   --mail-dir=<dir>    where outbound emails are recorded (JSONL)
//   --enqueue=1         submit one missing-info email task (attempt 1 only)
//   --answer=<text>     seed the owner's ANSWER reply before start (attempt 2)
//   --auto-approve=1    after start, approve any pending ACTION approval via the
//                       email channel (the send-reply gate after the ask resolves)
// Emits JSON marker lines on stdout:
//   {"marker":"task-created","taskId":...} and {"marker":"ask-delivered","approvalId":...}
// The workflow parks inside the info ask (a DBOS checkpointed waiting step); a
// SIGKILL there must resume once the owner's answer lands in the reply folder.
import { appendFile, mkdir } from "node:fs/promises";
import { connect } from "@speedai/audit";
import { loadSettings } from "@speedai/config";
import { createInboxApp, MockEmailAdapter, type EmailMessage } from "../src/index.ts";

const args = new Map(process.argv.slice(2).map((arg) => {
  const [key, value = ""] = arg.replace(/^--/, "").split("=");
  return [key, value];
}));
const workspaceId = args.get("workspace") ?? "ws-ask-fixture";
const mailDir = args.get("mail-dir") ?? ".";
const shouldEnqueue = args.get("enqueue") === "1";
const answer = args.get("answer");
const autoApprove = args.get("auto-approve") === "1";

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
  id: "em-ask",
  from: "client@vendor.example",
  subject: "Need the contract number",
  body: "can you send me the contract number for the renewal?",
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

  if (answer !== null && answer !== undefined && answer.length > 0) {
    // The owner's ANSWER is already in the mail: find the pending info ask and
    // seed the reply email quoting its id (the email channel's receive path).
    const pending = await sql`SELECT id FROM approval.requests WHERE workspace_id = ${workspaceId} AND status = 'pending' AND kind = 'info' LIMIT 1`;
    const approvalId = String(pending[0]?.id);
    if (approvalId === "undefined") {
      throw new Error(`fixture: no pending info ask in workspace ${workspaceId} — nothing to answer`);
    }
    adapter.add({
      id: "ask-answer-1",
      from: "owner@acme.test",
      subject: `Re: [approval:${approvalId}] ask-owner`,
      body: `${answer}\n`,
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

  if (autoApprove) {
    // After the ask resolves, the send-reply approval gates the send — approve it
    // through the same email channel so the whole flow is owner-driven.
    void (async () => {
      for (;;) {
        const pending = await sql`SELECT id FROM approval.requests WHERE workspace_id = ${workspaceId} AND status = 'pending' AND kind = 'action' LIMIT 1`;
        const approvalId = String(pending[0]?.id);
        if (approvalId !== "undefined") {
          adapter.add({
            id: `auto-approve-${approvalId}`,
            from: "owner@acme.test",
            subject: `Re: [approval:${approvalId}] send-reply`,
            body: "approve\n",
            receivedAt: "2026-12-01T09:06:00.000Z",
            folder: settings.approval.email?.replyFolder ?? "Approvals",
          });
          await app.processApprovalReplies();
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    })();
  }

  // Signal when the info ask has actually gone out over the email channel.
  const pollDelivered = async (): Promise<void> => {
    for (;;) {
      const rows = await sql`SELECT id, kind, delivered_channels FROM approval.requests WHERE workspace_id = ${workspaceId} AND status = 'pending' AND kind = 'info' LIMIT 1`;
      const row = rows[0] as unknown as { id: string; delivered_channels?: string[] } | undefined;
      if (row !== undefined && (row.delivered_channels ?? []).includes("email")) {
        marker({ marker: "ask-delivered", approvalId: row.id });
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };
  void pollDelivered();
}

void main().catch((err: unknown) => {
  console.error("ask fixture failed:", err);
  process.exitCode = 1;
});
