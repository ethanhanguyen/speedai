// M4 end-to-end: receipt-image task through artifacts + extraction (graded) +
// memory thread recall + the case entity — one app process (DBOS registers
// once), all with the mock model (zero API cost), all reconstructed from the
// audit log.
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readEvents } from "@speedai/audit";
import { MockLanguageModelV4 } from "ai/test";
import type { LanguageModelV4GenerateResult } from "@ai-sdk/provider";
import { createRuntimeTestDb, testSettings, waitForTaskStatus, type RuntimeTestDb } from "@speedai/runtime/testing";
import { artifactExtractedGrader } from "@speedai/quality";
import type { Settings } from "@speedai/config";
import { createInboxApp, MockEmailAdapter, RunHistorySchema, type EmailMessage, type InboxApp } from "./index.ts";

let db: RuntimeTestDb;
let historyDir: string;
let app: InboxApp;
let adapter: MockEmailAdapter;
const RECEIPT_BYTES = new TextEncoder().encode("%PNG fake receipt image bytes");
const DEADLINE_MS = 30_000;

function textResult(text: string): LanguageModelV4GenerateResult {
  return {
    content: [{ type: "text", text }],
    finishReason: { unified: "stop", raw: "stop" },
    usage: {
      inputTokens: { total: 20, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
      outputTokens: { total: 10, text: undefined, reasoning: undefined },
    },
    warnings: [],
  } as unknown as LanguageModelV4GenerateResult;
}

function receiptEmail(id: string, from: string, body: string): EmailMessage {
  return {
    id,
    from,
    subject: "Receipt attached",
    body,
    receivedAt: "2026-12-01T10:00:00.000Z",
    folder: "INBOX",
    attachments: [{ filename: "receipt.png", contentType: "image/png", bytes: RECEIPT_BYTES }],
  };
}

function missingInfoEmail(id: string, extra: string): EmailMessage {
  return {
    id,
    from: "client@vendor.example",
    subject: "Need the contract number",
    body: `can you send me the contract number for the renewal? ${extra}`,
    receivedAt: "2026-12-01T10:00:00.000Z",
    folder: "INBOX",
  };
}

async function eventsFor(taskId: string) {
  return (await readEvents(db.appSql, { workspaceId: app.config.workspaceId, runId: `run_${taskId}`, limit: 1_000 })).events;
}

async function outputsOf(taskId: string): Promise<Record<string, unknown>> {
  const events = await eventsFor(taskId);
  const step = events.find((event) => event.type === "step.checkpoint" && (event.payload as { name?: string }).name === "outputs" && (event.payload as { status?: string }).status === "completed");
  return ((step?.payload as { result?: Record<string, unknown> }).result ?? {}) as Record<string, unknown>;
}

async function pendingApprovals(): Promise<{ id: string; tool: string }[]> {
  const rows = await db.appSql`SELECT id, tool FROM approval.requests WHERE workspace_id = ${app.config.workspaceId} AND status = 'pending' ORDER BY requested_at`;
  return (rows as unknown as { id: string; tool: string }[]).map((row) => ({ id: String(row.id), tool: String(row.tool) }));
}

/** Poll until `predicate` holds; throws with `what` after the deadline. */
async function pollUntil(what: string, predicate: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + DEADLINE_MS;
  for (;;) {
    if (await predicate()) {
      return;
    }
    if (Date.now() > deadline) {
      throw new Error(`${what} within ${String(DEADLINE_MS)}ms`);
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/** The single task id of an ingest run, or a loud failure. */
async function oneTaskOf(taskIds: string[]): Promise<string> {
  const taskId = taskIds[0];
  if (taskId === undefined) {
    throw new Error("expected exactly one task from ingestInbox");
  }
  return taskId;
}

/** Approve every currently pending approval via the email channel receive path. */
async function approveAllPending(): Promise<void> {
  for (const approval of await pendingApprovals()) {
    adapter.add({
      id: `approve-${approval.id}`,
      from: "owner@acme.test",
      subject: `Re: [approval:${approval.id}] ${approval.tool}`,
      body: "approve\n",
      receivedAt: new Date().toISOString(),
      folder: "Approvals",
    });
  }
  await app.processApprovalReplies();
}

beforeAll(async () => {
  db = await createRuntimeTestDb();
  historyDir = await mkdtemp(join(tmpdir(), "inbox-m4-"));
  const settings: Settings = testSettings(db, {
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
  adapter = new MockEmailAdapter([]);
  app = createInboxApp({
    settings,
    sql: db.appSql,
    migrationSql: db.adminSql,
    adapter,
    // The extraction model: mock in CI — zero API cost, priced in config.
    models: { "mock-model": new MockLanguageModelV4({ modelId: "mock-model", doGenerate: textResult("Merchant: Acme Corp; Total: 42.00 USD; Date: 2026-12-01") }) },
  });
  await app.start();
}, 60_000);

afterAll(async () => {
  await app?.stop();
  await db?.stop();
  await rm(historyDir, { recursive: true, force: true });
}, 60_000);

describe("M4 receipt-image end-to-end", () => {
  it("image in → artifact stored → extracted via the priced VLM path → decision; the audit trail references both hashes", async () => {
    adapter.add(receiptEmail("em-receipt", "vendor@acme.com", "can you process the attached receipt for reimbursement"));
    const taskId = await oneTaskOf(await app.ingestInbox());
    await waitForTaskStatus(db.appSql, taskId, "running", DEADLINE_MS);

    // Action-needed → the reply parks in the approval queue; approve via email.
    await pollUntil("expected a pending send-reply approval", async () => (await pendingApprovals()).some((approval) => approval.tool === "send-reply"));
    await approveAllPending();
    await waitForTaskStatus(db.appSql, taskId, "completed", DEADLINE_MS);

    const events = await eventsFor(taskId);
    const stored = events.filter((event) => event.type === "artifact.stored").map((event) => event.payload as { contentHash: string; contentType: string });
    const imageHash = stored.find((artifact) => artifact.contentType === "image/png")?.contentHash;
    expect(imageHash).toBeDefined();

    const extracted = events.filter((event) => event.type === "artifact.extracted").map((event) => event.payload as { artifactId: string; extractor: string; outputRef: string });
    const vlm = extracted.find((extraction) => extraction.extractor === "vlm");
    expect(vlm).toBeDefined();
    // The audit trail references the source hash AND the output hash.
    expect(vlm?.artifactId).toBe(imageHash);
    expect(vlm?.outputRef).toMatch(/^sha256:[0-9a-f]{64}$/);

    // The extraction model call is priced and audited like any other.
    expect(events.some((event) => event.type === "model.call")).toBe(true);

    // Graded: the process grader passes on this run's transcript.
    const verdict = await artifactExtractedGrader({ name: "artifact-extraction" }).grade({ scenario: { id: "m4-receipt", expected: {} }, transcript: events });
    expect(verdict.passed, verdict.detail).toBe(true);

    // Decision + outputs: action-needed with the extracted text in outputs.
    const outputs = await outputsOf(taskId);
    expect((outputs["classification"] as { label: string }).label).toBe("action-needed");
    expect((outputs["extractions"] as { text: string }[])[0]?.text).toContain("42.00 USD");

    adapter.remove("em-receipt");
    const history = RunHistorySchema.parse(JSON.parse(await readFile(join(historyDir, `run_${taskId}.json`), "utf8")));
    expect((history.outputs as { classification?: { label: string } }).classification?.label).toBe("action-needed");
  }, 120_000);

  it("memory recall: a repeated missing-info email on the same thread reuses the recorded decision instead of asking again", async () => {
    // First email: missing info → the run parks on the ask; the owner answers
    // via the email channel, then approves the reply.
    adapter.add(missingInfoEmail("em-thread-1", ""));
    const firstTask = await oneTaskOf(await app.ingestInbox());
    await pollUntil("expected a pending info ask", async () => (await pendingApprovals()).some((approval) => approval.tool.startsWith("ask:")));
    const ask = (await pendingApprovals()).find((approval) => approval.tool.startsWith("ask:"));
    expect(ask).toBeDefined();
    adapter.add({
      id: "answer-1",
      from: "owner@acme.test",
      subject: `Re: [approval:${ask?.id}] ${ask?.tool}`,
      body: "Contract number is ACME-2026-0117.\n",
      receivedAt: new Date().toISOString(),
      folder: "Approvals",
    });
    await app.processApprovalReplies();
    await pollUntil("expected a pending send-reply approval", async () => (await pendingApprovals()).some((approval) => approval.tool === "send-reply"));
    await approveAllPending();
    await waitForTaskStatus(db.appSql, firstTask, "completed", DEADLINE_MS);

    // Second email on the SAME thread: no new ask — the recorded decision is reused.
    adapter.add(missingInfoEmail("em-thread-2", "(follow-up)"));
    const secondTask = await oneTaskOf(await app.ingestInbox());
    await pollUntil("expected the second run to reach its reply approval", async () => (await pendingApprovals()).some((approval) => approval.tool === "send-reply"));
    const secondEvents = await eventsFor(secondTask);
    const secondAsks = secondEvents.filter((event) => event.type === "approval.request" && (event.payload as { kind?: string }).kind === "info");
    expect(secondAsks).toEqual([]);
    await approveAllPending();
    await waitForTaskStatus(db.appSql, secondTask, "completed", DEADLINE_MS);

    const outputs = await outputsOf(secondTask);
    expect(outputs["ownerAnswer"]).toContain("ACME-2026-0117");
    expect(outputs["memoryNote"]).toBeDefined();
    adapter.remove("em-thread-1");
    adapter.remove("em-thread-2");
  }, 120_000);

  it("case entity: runs attach to a case via payload.caseId and the log alone carries the attachment", async () => {
    // FYI body → the run completes autonomously (no approval gates in this test).
    adapter.add(receiptEmail("em-case-1", "vendor@acme.com", "sharing the attached receipt for your records"));
    const caseId = await app.createCase("Acme onboarding");
    const taskId = await oneTaskOf(await app.ingestInbox({ caseId }));
    await waitForTaskStatus(db.appSql, taskId, "completed", DEADLINE_MS);

    // The case attachment is a task.intake payload field — the console case
    // view projects the run list from the log alone (buildCaseView, M4).
    const allEvents = (await readEvents(db.appSql, { workspaceId: app.config.workspaceId, limit: 1_000 })).events;
    const attached = allEvents.filter((event) => event.type === "task.intake" && (event.payload as { caseId?: string }).caseId === caseId);
    expect(attached.map((event) => event.taskId)).toEqual([taskId]);
    adapter.remove("em-case-1");
  }, 120_000);
});
