// The M3.5 graph exercised by the reference app (the contract): a missing-info
// email takes the ask branch — the run ASKS the owner instead of inventing an
// answer — and the owner's typed answer becomes the reply body, gated by the
// send-reply approval as any consequential action. Separate file: DBOS workflow
// registration is process-global, one app per worker.
import { readEvents } from "@speedai/audit";
import { createRuntimeTestDb, testSettings, waitForTaskStatus, type RuntimeTestDb } from "@speedai/runtime/testing";
import { join } from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createInboxApp, MockEmailAdapter } from "./index.ts";

let db: RuntimeTestDb;
let historyDir: string;

beforeAll(async () => {
  db = await createRuntimeTestDb();
  historyDir = await mkdtemp(join(tmpdir(), "inbox-graph-runs-"));
}, 60_000);

afterAll(async () => {
  await db?.stop();
  await rm(historyDir, { recursive: true, force: true });
}, 60_000);

describe("inbox triage v2 graph — branch + askHuman", () => {
  it("missing information ASKS the owner; the reply carries the typed answer, fully audited", async () => {
    const settings = testSettings(db, {
      workspace: {
        runtime: { queue: { pollIntervalMs: 25 } },
        workflow: { inbox: { runHistoryDir: historyDir } },
        approval: {
          pollIntervalMs: 10,
          enabledChannels: ["console", "email"],
          email: { ownerAddress: "owner@acme.test", replyFolder: "Approvals" },
          roles: { owner: ["owner@acme.test"] },
        },
      },
    });
    const missingInfoEmail = {
      id: "em-missing-info",
      from: "client@vendor.example",
      subject: "Need the contract number",
      body: "can you send me the contract number for the renewal?",
      receivedAt: "2026-12-01T10:00:00.000Z",
      folder: "INBOX",
    };
    const adapter = new MockEmailAdapter([missingInfoEmail]);
    const app = createInboxApp({ settings, sql: db.appSql, migrationSql: db.adminSql, adapter });
    await app.start();

    const taskIds = await app.ingestInbox();
    expect(taskIds).toHaveLength(1);

    // The run parks on the info ask: a kind=info request in the SAME queue the
    // action approvals use — one queue, one delivery path (invariant 2).
    const askDeadline = Date.now() + 30_000;
    let askId = "";
    for (;;) {
      const rows = await db.appSql`SELECT id, kind, question FROM approval.requests WHERE workspace_id = ${app.config.workspaceId} AND status = 'pending'`;
      if (rows.length > 0) {
        askId = String((rows[0] as unknown as { id: string }).id);
        expect(String((rows[0] as unknown as { kind: string }).kind)).toBe("info");
        expect(String((rows[0] as unknown as { question: string }).question)).toContain("contract number");
        break;
      }
      if (Date.now() > askDeadline) {
        throw new Error("expected a pending info ask within 30s");
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }

    // The owner answers via email (free text — the answer path).
    adapter.add({
      id: "ask-reply-1",
      from: "owner@acme.test",
      subject: `Re: [approval:${askId}] ask-owner`,
      body: "The contract number is CTR-2026-114.\n",
      receivedAt: "2026-12-01T10:05:00.000Z",
      folder: settings.approval.email?.replyFolder ?? "Approvals",
    });
    await app.processApprovalReplies();

    // The ask resolves, the reply step drafts WITH the answer, and the send-reply
    // approval gates the send — approve it the same way.
    const approveDeadline = Date.now() + 30_000;
    for (;;) {
      const rows = await db.appSql`SELECT id FROM approval.requests WHERE workspace_id = ${app.config.workspaceId} AND status = 'pending' AND kind = 'action'`;
      if (rows.length > 0) {
        const sendApprovalId = String((rows[0] as unknown as { id: string }).id);
        adapter.add({
          id: `ask-reply-2-${sendApprovalId}`,
          from: "owner@acme.test",
          subject: `Re: [approval:${sendApprovalId}] send-reply`,
          body: "approve\n",
          receivedAt: "2026-12-01T10:06:00.000Z",
          folder: settings.approval.email?.replyFolder ?? "Approvals",
        });
        await app.processApprovalReplies();
        break;
      }
      if (Date.now() > approveDeadline) {
        throw new Error("expected the send-reply approval request within 30s");
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    await waitForTaskStatus(db.appSql, String(taskIds[0]), "completed", 30_000);

    // The full audit trail: info ask → typed answer (attributed) → action
    // approval → executed; the reply body IS the owner's answer.
    const events = (await readEvents(db.appSql, { workspaceId: app.config.workspaceId, runId: `run_${String(taskIds[0])}`, limit: 200 })).events;
    const decisions = events.filter((e) => e.type === "approval.decision");
    expect(decisions).toHaveLength(2);
    expect(decisions[0]?.payload).toMatchObject({ approvalId: askId, decision: "answer", actor: "owner@acme.test", channel: "email", kind: "info", answer: "The contract number is CTR-2026-114." });
    expect(decisions[1]?.payload).toMatchObject({ decision: "approve", actor: "owner@acme.test", channel: "email", kind: "action" });
    const actions = events.filter((e) => e.type === "action.executed");
    expect(actions).toHaveLength(1);
    const outputsStep = events.find((e) => e.type === "step.checkpoint" && (e.payload as { name?: string }).name === "outputs" && (e.payload as { status?: string }).status === "completed");
    const outputs = (outputsStep?.payload as { result?: { reply?: { body: string }; ownerAnswer?: string } }).result;
    expect(outputs?.ownerAnswer).toBe("The contract number is CTR-2026-114.");
    expect(outputs?.reply?.body).toBe("The contract number is CTR-2026-114.");

    await app.stop();
  }, 120_000);
});
