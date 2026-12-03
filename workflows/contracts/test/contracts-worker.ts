// Test fixture (not shipped): a killable contracts-pack worker driven by argv,
// used by the M5b restart-resume test (the M2a gate re-run through this pack,
// under pack-level load: several contracts in flight at once).
//   --workspace=<id>   workspace to run in
//   --mail-dir=<dir>   where the outbound approval-request emails are recorded (JSONL)
//   --enqueue=<n>      submit n contract tasks (attempt 1 only)
//   --reply=approve    seed the owner's email reply for EVERY pending approval before start (attempt 2)
// Emits JSON marker lines on stdout:
//   {"marker":"task-created","taskId":...}
//   {"marker":"approval-delivered","approvalId":...,"taskId":...}
// The workflows park inside the approval gateway's wait (a DBOS checkpointed
// step); a SIGKILL there must resume on the next launch once the owner's replies
// land in the approval reply folder.
import { appendFile, mkdir } from "node:fs/promises";
import { connect } from "@speedai/audit";
import { loadSettings } from "@speedai/config";
import { buildContractPdf, createContractsApp, MockContractSource } from "../src/index.ts";

const args = new Map(process.argv.slice(2).map((arg) => {
  const [key, value = ""] = arg.replace(/^--/, "").split("=");
  return [key, value];
}));
const workspaceId = args.get("workspace") ?? "ws-contracts-fixture";
const mailDir = args.get("mail-dir") ?? ".";
const enqueueCount = Number(args.get("enqueue") ?? "0");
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
      roles: { owner: ["owner@example.test"] },
      enabledChannels: ["console", "email"],
      email: { ownerAddress: "owner@example.test", replyFolder: "Approvals" },
    },
  },
}).settings;

/** Four in-flight contracts, every one requiring a routed decision — each parks on its own approval. */
const FIXTURE_CONTRACTS: { id: string; lines: string[] }[] = [
  {
    id: "fx-contract-1",
    lines: ["MUTUAL NON-DISCLOSURE AGREEMENT", "", "Counterparty: Fixture One Inc", "Effective date: 2026-12-01", "Contract type: NDA", "", "2. Limitation of Liability", "Each party's liability is unlimited.", "", "8. Governing Law", "Delaware law applies."],
  },
  {
    id: "fx-contract-2",
    lines: ["MUTUAL NON-DISCLOSURE AGREEMENT", "", "Counterparty: Fixture Two Inc", "Effective date: 2026-12-01", "Contract type: NDA", "", "2. Limitation of Liability", "Each party's aggregate liability is limited to $5,000,000.", "", "8. Governing Law", "Delaware law applies."],
  },
  {
    id: "fx-contract-3",
    lines: ["MASTER SERVICES AGREEMENT", "", "Counterparty: Fixture Three Inc", "Effective date: 2026-12-01", "Contract type: MSA", "", "3. Intellectual Property", "All intellectual property created during the term vests in the Company.", "", "8. Governing Law", "Delaware law applies."],
  },
  {
    id: "fx-contract-4",
    lines: ["MASTER SERVICES AGREEMENT", "", "Counterparty: Fixture Four Inc", "Effective date: 2026-12-01", "Contract type: MSA", "", "1. Confidentiality", "Confidential for 10 years.", "", "8. Governing Law", "Delaware law applies."],
  },
];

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
  const source = new MockContractSource(
    FIXTURE_CONTRACTS.map((contract) => ({
      id: contract.id,
      from: `legal@${contract.id}.example`,
      subject: `Contract for review: ${contract.id}`,
      body: "Please review the attached agreement.",
      receivedAt: "2026-12-01T09:00:00.000Z",
      folder: "Contracts",
      attachments: [{ filename: "contract.pdf", contentType: "application/pdf", bytes: buildContractPdf(contract.lines) }],
    })),
  );
  const sql = connect(settings.db.url);

  const app = createContractsApp({ settings, sql, source, routingTransport: fileTransport });

  if (reply !== null && reply !== undefined && reply.length > 0) {
    // The owner's replies are already decided: seed a reply email for EVERY
    // pending approval quoting its id (the email channel's receive path), then
    // the started runtime applies them and the parked runs resume.
    const pending = await sql`SELECT id FROM approval.requests WHERE workspace_id = ${workspaceId} AND status = 'pending'`;
    for (const row of pending as unknown as { id: string }[]) {
      app.mailbox.add({
        id: `reply-${row.id}`,
        from: "owner@example.test",
        subject: `Re: [approval:${row.id}] contracts-review`,
        body: "approve\n",
        receivedAt: "2026-12-01T09:05:00.000Z",
        folder: settings.approval.email?.replyFolder ?? "Approvals",
      });
    }
  }

  await app.start();

  if (enqueueCount > 0) {
    for (const contract of FIXTURE_CONTRACTS.slice(0, enqueueCount) as { id: string }[]) {
      const { taskId } = await app.runtime.intake.submit({
        workspaceId,
        trigger: "emailInbound",
        title: `contract: ${contract.id}`,
        payload: { workflow: "contracts-review", contractId: contract.id },
      });
      marker({ marker: "task-created", taskId });
    }
  }

  // Signal when each pending approval request has actually gone out over the email channel.
  const seen = new Set<string>();
  const pollDelivered = async (): Promise<void> => {
    for (;;) {
      const rows = await sql`SELECT id, task_id, delivered_channels FROM approval.requests WHERE workspace_id = ${workspaceId} AND status = 'pending'`;
      for (const row of rows as unknown as { id: string; task_id: string; delivered_channels?: string[] }[]) {
        if (seen.has(row.id)) {
          continue;
        }
        if ((row.delivered_channels ?? []).includes("email")) {
          seen.add(row.id);
          marker({ marker: "approval-delivered", approvalId: row.id, taskId: row.task_id });
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };
  void pollDelivered();

  // The owner's replies are processed on the runtime's own cadence once seeded —
  // drive the receive path here so the parked runs resume without the harness.
  if (reply !== null && reply !== undefined && reply.length > 0) {
    const drive = async (): Promise<void> => {
      for (;;) {
        await app.processApprovalReplies();
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    };
    void drive();
  }
}

void main().catch((err: unknown) => {
  console.error("contracts fixture failed:", err);
  process.exitCode = 1;
});
