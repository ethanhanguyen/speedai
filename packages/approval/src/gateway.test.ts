// Approval gateway tests (M2a): persistent queue rows, audited decisions with
// attribution, SLA escalation chains, replay-safe redelivery, actor authorization,
// and the email-reply parse path. Tests are written against the config contract —
// every threshold comes from the loaded settings override.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readEvents } from "@speedai/audit";
import { createRuntimeTestDb, testSettings, type RuntimeTestDb } from "@speedai/runtime/testing";
import type { ApprovalDecision, ApprovalRequest } from "@speedai/runtime";
import { createLogger } from "@speedai/config";
import { createApprovalGateway, createDelivery, parseApprovalReply, processApprovalReply, type DeliveryChannel, type DeliveryMessage } from "./index.ts";
import { migrateApproval } from "./gateway.ts";

let db: RuntimeTestDb;
let workspaceCounter = 0;
let WS = "ws-approval";

beforeAll(async () => {
  db = await createRuntimeTestDb();
}, 60_000);

afterAll(async () => {
  await db?.stop();
}, 60_000);

beforeEach(async () => {
  await migrateApproval(db.adminSql);
  // Unique workspace per test — audit events and approval rows never leak between tests.
  workspaceCounter += 1;
  WS = `ws-approval-${String(workspaceCounter)}`;
});

function request(overrides?: Partial<ApprovalRequest>): ApprovalRequest {
  const approvalId = overrides?.approvalId ?? `apr_${String(Math.random()).replace(".", "").padEnd(64, "0").slice(0, 64)}`;
  return {
    approvalId,
    workspaceId: WS,
    taskId: "task-1",
    runId: "run_task-1",
    tool: "send-reply",
    riskLevel: "consequential",
    summary: 'send "hello" to pm@vendor.example',
    ...overrides,
  };
}

function harness(overrides?: {
  chain?: { role: string; waitSeconds: number }[];
  roles?: Record<string, string[]>;
  channels?: DeliveryChannel[];
  answerMaxChars?: number;
}) {
  const settings = testSettings(db, {
    workspace: {
      approval: {
        pollIntervalMs: 10,
        escalationChain: overrides?.chain ?? [{ role: "owner", waitSeconds: 3_600 }],
        roles: overrides?.roles ?? { owner: ["owner@acme.test"] },
        enabledChannels: overrides?.channels?.map((channel) => channel.name) ?? ["console"],
        ...(overrides?.answerMaxChars !== undefined ? { answerMaxChars: overrides.answerMaxChars } : {}),
      },
    },
  });
  const delivered: DeliveryMessage[] = [];
  const channels: DeliveryChannel[] = overrides?.channels ?? [
    {
      name: "console",
      send: async (message) => {
        delivered.push(message);
      },
    },
  ];
  const delivery = createDelivery({ settings, channels });
  const log = createLogger(settings, { workspaceId: WS });
  const gateway = createApprovalGateway({ settings, sql: db.appSql, delivery });
  return { settings, gateway, delivery, delivered, log };
}

async function pendingRow(approvalId: string): Promise<Record<string, unknown> | undefined> {
  const rows = await db.appSql`SELECT * FROM approval.requests WHERE id = ${approvalId}`;
  return rows[0] as unknown as Record<string, unknown> | undefined;
}

describe("approval gateway — decision lifecycle", () => {
  it("persists the request, delivers it once, and resumes on a submitted decision", async () => {
    const { gateway, delivered } = harness();
    const pendingDecision = gateway.decide(request());
    // Wait for the request to be persisted + delivered without resolving the decision.
    for (let i = 0; i < 100 && delivered.length === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(delivered).toHaveLength(1);
    expect(delivered[0]).toMatchObject({ kind: "approval.request", tool: "send-reply", approvalId: expect.any(String) });

    const approvalId = (delivered[0] as Extract<DeliveryMessage, { kind: "approval.request" }>).approvalId;
    const result = await gateway.submitDecision({ approvalId, decision: "approve", actor: "owner@acme.test", channel: "email" });
    expect(result.applied).toBe(true);

    const decision = (await pendingDecision) as ApprovalDecision;
    expect(decision).toMatchObject({ decision: "approve", actor: "owner@acme.test" });

    // The decision is fully audited: approval.decision event with actor + channel attribution.
    const events = (await readEvents(db.appSql, { workspaceId: WS, types: ["approval.decision"], limit: 10 })).events;
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toMatchObject({ approvalId, decision: "approve", actor: "owner@acme.test", edits: null });

    const row = await pendingRow(approvalId);
    expect(row?.status).toBe("decided");
  });

  it("redelivery is idempotent: an already-decided approval is not re-asked", async () => {
    const { gateway, delivered } = harness();
    const req = request();
    const pendingDecision = gateway.decide(req);
    for (let i = 0; i < 100 && delivered.length === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const approvalId = (delivered[0] as Extract<DeliveryMessage, { kind: "approval.request" }>).approvalId;
    await gateway.submitDecision({ approvalId, decision: "reject", actor: "owner@acme.test", channel: "console" });
    expect(await pendingDecision).toMatchObject({ decision: "reject" });

    // A replayed step calls decide() again — same row, stored decision, no re-delivery.
    const before = delivered.length;
    expect(await gateway.decide(req)).toMatchObject({ decision: "reject" });
    expect(delivered).toHaveLength(before);

    // A duplicate submitDecision is a no-op, not a second audit record.
    const duplicate = await gateway.submitDecision({ approvalId, decision: "approve", actor: "owner@acme.test", channel: "console" });
    expect(duplicate.applied).toBe(false);
    const events = (await readEvents(db.appSql, { workspaceId: WS, types: ["approval.decision"], limit: 10 })).events;
    expect(events).toHaveLength(1);
  });

  it("records modify decisions with the edited args and exposes them to the caller", async () => {
    const { gateway, delivered } = harness();
    const pendingDecision = gateway.decide(request());
    for (let i = 0; i < 100 && delivered.length === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const approvalId = (delivered[0] as Extract<DeliveryMessage, { kind: "approval.request" }>).approvalId;
    const edits = { message: "edited reply text" };
    await gateway.submitDecision({ approvalId, decision: "modify", actor: "owner@acme.test", args: edits, channel: "console" });
    const decision = (await pendingDecision) as ApprovalDecision;
    expect(decision).toEqual({ decision: "modify", actor: "owner@acme.test", args: edits });

    const events = (await readEvents(db.appSql, { workspaceId: WS, types: ["approval.decision"], limit: 10 })).events;
    expect(events[0]?.payload).toMatchObject({ decision: "modify", edits });
  });

  it("rejects decisions from actors outside every configured role — audited in the log, not applied", async () => {
    const { gateway, delivered, log } = harness();
    const pendingDecision = gateway.decide(request());
    for (let i = 0; i < 100 && delivered.length === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const approvalId = (delivered[0] as Extract<DeliveryMessage, { kind: "approval.request" }>).approvalId;
    const result = await gateway.submitDecision({ approvalId, decision: "approve", actor: "intruder@evil.test", channel: "email" });
    expect(result.applied).toBe(false);
    const events = (await readEvents(db.appSql, { workspaceId: WS, types: ["approval.decision"], limit: 10 })).events;
    expect(events).toHaveLength(0);
    void log;

    // The gate still waits; the legitimate decision then completes it.
    const legit = await gateway.submitDecision({ approvalId, decision: "approve", actor: "owner@acme.test", channel: "email" });
    expect(legit.applied).toBe(true);
    expect(await pendingDecision).toMatchObject({ decision: "approve", actor: "owner@acme.test" });
  });

  it("readDecision is the protection hook: the completed record for an approval id", async () => {
    const { gateway, delivered } = harness();
    const pendingDecision = gateway.decide(request());
    for (let i = 0; i < 100 && delivered.length === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const approvalId = (delivered[0] as Extract<DeliveryMessage, { kind: "approval.request" }>).approvalId;
    expect(await gateway.readDecision(approvalId)).toBeNull();
    await gateway.submitDecision({ approvalId, decision: "approve", actor: "owner@acme.test", channel: "email" });
    await pendingDecision;
    const record = await gateway.readDecision(approvalId);
    expect(record).toMatchObject({ approvalId, decision: "approve", actor: "owner@acme.test", channel: "email" });
    expect(record?.decidedAt.length).toBeGreaterThan(0);
  });
});

describe("approval gateway — SLA escalation chain", () => {
  it("walks the configured chain tier by tier, then exhausts loudly", async () => {
    const { gateway, delivered } = harness({
      chain: [
        { role: "owner", waitSeconds: 0.05 },
        { role: "manager", waitSeconds: 0.05 },
      ],
      roles: { owner: ["owner@acme.test"], manager: ["manager@acme.test"] },
    });
    const req = request();
    await expect(gateway.decide(req)).rejects.toThrow(/escalation chain of 2 tier\(s\) exhausted/);

    // Two tiers → two escalation.raised events; the second one names the exhausted chain.
    const events = (await readEvents(db.appSql, { workspaceId: WS, types: ["escalation.raised"], limit: 10 })).events;
    expect(events).toHaveLength(2);
    const first = events[0]?.payload as { reason: string; attempt: number; notified: string[] };
    expect(first.attempt).toBe(1);
    expect(first.notified).toEqual(["manager@acme.test"]);
    const second = events[1]?.payload as { attempt: number; notified: string[] };
    expect(second.attempt).toBe(2);
    expect(second.notified).toEqual([]);

    // The escalation message went out through the delivery layer too.
    expect(delivered.some((m) => m.kind === "escalation")).toBe(true);

    // The row records the consumed chain — a replay does not re-wait.
    const row = await pendingRow(req.approvalId);
    expect(Number(row?.chain_index)).toBe(2);
  });

  it("resumes without re-delivering when decide() re-enters after a crash mid-wait", async () => {
    const { gateway, delivered } = harness();
    const req = request();
    const first = gateway.decide(req);
    for (let i = 0; i < 100 && delivered.length === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const approvalId = (delivered[0] as Extract<DeliveryMessage, { kind: "approval.request" }>).approvalId;

    // Simulate a second worker re-entering decide() while the first still waits
    // (both end when the decision lands — the row is the single source of truth).
    const second = gateway.decide(req);
    await gateway.submitDecision({ approvalId, decision: "approve", actor: "owner@acme.test", channel: "email" });
    expect(await first).toMatchObject({ decision: "approve" });
    expect(await second).toMatchObject({ decision: "approve" });

    // Exactly one queue row, one decision record, one delivery per channel.
    const rows = await db.appSql`SELECT count(*)::int AS n FROM approval.requests WHERE id = ${approvalId}`;
    expect(Number((rows[0] as unknown as { n: number }).n)).toBe(1);
    const decisions = await db.appSql`SELECT count(*)::int AS n FROM approval.decisions WHERE approval_id = ${approvalId}`;
    expect(Number((decisions[0] as unknown as { n: number }).n)).toBe(1);
    expect(delivered.filter((m) => m.kind === "approval.request")).toHaveLength(1);
  });
});

describe("email reply parsing", () => {
  it("parses the quoted approval id and the decision keyword", () => {
    const parsed = parseApprovalReply({
      from: "owner@acme.test",
      subject: "Re: [approval:apr_abc123] send-reply: send \"hello\"",
      body: "APPROVE\n\nlooks good",
    });
    expect(parsed).toEqual({ ok: true, approvalId: "apr_abc123", decision: "approve", actor: "owner@acme.test" });

    const rejected = parseApprovalReply({ from: "o@x.test", subject: "Re: [approval:apr_abc123] send-reply: s", body: "reject — wrong recipient" });
    expect(rejected).toMatchObject({ ok: true, decision: "reject" });
  });

  it("returns null for non-reply mail, parses decisions, and treats free text as an answer (validated by the gateway)", () => {
    expect(parseApprovalReply({ from: "a@b.test", subject: "lunch?", body: "want to grab lunch" })).toBeNull();
    // Free text IS an answer (M3.5 askHuman) — the gateway rejects it loudly when
    // the request was an action approval (see submitDecision's kind validation).
    const answer = parseApprovalReply({ from: "a@b.test", subject: "Re: [approval:apr_abc123] x", body: "maybe???" });
    expect(answer).toMatchObject({ ok: true, decision: "answer", answer: "maybe???" });
    expect(parseApprovalReply({ from: "a@b.test", subject: "Re: [approval:apr_abc123] x", body: "  \n  " })).toMatchObject({ ok: false });
  });

  it("processApprovalReply routes parsed replies into the gateway with email attribution", async () => {
    const { gateway, delivered, log } = harness();
    const pendingDecision = gateway.decide(request());
    for (let i = 0; i < 100 && delivered.length === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const approvalId = (delivered[0] as Extract<DeliveryMessage, { kind: "approval.request" }>).approvalId;
    const result = await processApprovalReply(
      { gateway, log },
      { from: "owner@acme.test", subject: `Re: [approval:${approvalId}] send-reply: send "hello"`, body: "approve" },
    );
    expect(result.applied).toBe(true);
    const decision = (await pendingDecision) as ApprovalDecision;
    expect(decision.actor).toBe("owner@acme.test");
    // The audit event carries the full attribution including the channel.
    const events = (await readEvents(db.appSql, { workspaceId: WS, types: ["approval.decision"], limit: 10 })).events;
    expect(events[0]?.payload).toMatchObject({ approvalId, decision: "approve", actor: "owner@acme.test", edits: null, channel: "email" });
  });
});

// ----------------------------------------------- info asks (M3.5 askHuman) --

describe("info asks (M3.5 askHuman) — the same queue, one delivery path", () => {
  function infoRequest(overrides?: Partial<ApprovalRequest>): ApprovalRequest {
    return request({
      tool: "ask:missing-info",
      riskLevel: undefined,
      kind: "info",
      question: "What is the invoice number?",
      summary: "What is the invoice number?",
      ...overrides,
    });
  }

  it("parks in the same queue, delivers the question, and returns the typed answer with attribution", async () => {
    const { gateway, delivered, log } = harness();
    const pendingDecision = gateway.decide(infoRequest());
    for (let i = 0; i < 100 && delivered.length === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const message = delivered[0] as Extract<DeliveryMessage, { kind: "approval.request" }>;
    const approvalId = message.approvalId;
    expect(message.requestKind).toBe("info");
    expect(message.question).toBe("What is the invoice number?");

    const result = await gateway.submitDecision({ approvalId, decision: "answer", actor: "owner@acme.test", answer: "INV-2231", channel: "email" });
    expect(result.applied).toBe(true);

    const decision = (await pendingDecision) as ApprovalDecision;
    expect(decision).toMatchObject({ decision: "answer", actor: "owner@acme.test", answer: "INV-2231" });

    // The queue row carries the kind, question, and the answer-schema blob.
    const row = (await db.appSql`SELECT kind, question, answer_schema FROM approval.requests WHERE id = ${approvalId}`)[0] as unknown as { kind: string; question: string; answer_schema: unknown };
    expect(row.kind).toBe("info");
    expect(row.question).toBe("What is the invoice number?");

    const events = (await readEvents(db.appSql, { workspaceId: WS, types: ["approval.decision"], limit: 10 })).events;
    expect(events[0]?.payload).toMatchObject({ approvalId, decision: "answer", actor: "owner@acme.test", kind: "info", answer: "INV-2231", channel: "email" });
    void log;
  });

  it("rejects an answer on an action approval and approve/reject on an info ask — loudly, never applied", async () => {
    const { gateway, delivered } = harness();
    const action = gateway.decide(request());
    for (let i = 0; i < 100 && delivered.length === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const actionId = (delivered[0] as Extract<DeliveryMessage, { kind: "approval.request" }>).approvalId;
    const rejectedAnswer = await gateway.submitDecision({ approvalId: actionId, decision: "answer", actor: "owner@acme.test", answer: "x", channel: "console" });
    expect(rejectedAnswer.applied, `answer on action rejected: ${rejectedAnswer.reason ?? ""}`).toBe(false);
    const approvedAction = await gateway.submitDecision({ approvalId: actionId, decision: "approve", actor: "owner@acme.test", channel: "console" });
    expect(approvedAction.applied, `approve applied: ${approvedAction.reason ?? ""}`).toBe(true);
    await action;

    const { gateway: infoGateway, delivered: infoDelivered } = harness();
    const pendingInfo = infoGateway.decide(infoRequest());
    for (let i = 0; i < 100 && infoDelivered.length === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const infoId = (infoDelivered[0] as Extract<DeliveryMessage, { kind: "approval.request" }>).approvalId;
    const rejectedApprove = await infoGateway.submitDecision({ approvalId: infoId, decision: "approve", actor: "owner@acme.test", channel: "console" });
    expect(rejectedApprove.applied, `approve on info rejected: ${rejectedApprove.reason ?? ""}`).toBe(false);
    const answeredInfo = await infoGateway.submitDecision({ approvalId: infoId, decision: "answer", actor: "owner@acme.test", answer: "the answer", channel: "console" });
    expect(answeredInfo.applied, `answer applied: ${answeredInfo.reason ?? ""}`).toBe(true);
    await expect(pendingInfo).resolves.toMatchObject({ decision: "answer" });
  });

  it("rejects empty and oversized answers per the configured limit", async () => {
    const { gateway, delivered } = harness({ answerMaxChars: 10 });
    const pendingDecision = gateway.decide(infoRequest());
    for (let i = 0; i < 100 && delivered.length === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const approvalId = (delivered[0] as Extract<DeliveryMessage, { kind: "approval.request" }>).approvalId;
    expect(await gateway.submitDecision({ approvalId, decision: "answer", actor: "owner@acme.test", channel: "console" })).toMatchObject({ applied: false, reason: /non-empty answer/ });
    expect(await gateway.submitDecision({ approvalId, decision: "answer", actor: "owner@acme.test", answer: "0123456789X", channel: "console" })).toMatchObject({ applied: false, reason: /10-character limit/ });
    expect(await gateway.submitDecision({ approvalId, decision: "answer", actor: "owner@acme.test", answer: "short", channel: "console" })).toMatchObject({ applied: true });
    await expect(pendingDecision).resolves.toMatchObject({ answer: "short" });
  });

  it("an unanswered ask walks the same SLA chain and exhausts loudly", async () => {
    const { gateway } = harness({
      chain: [
        { role: "owner", waitSeconds: 0.01 },
        { role: "manager", waitSeconds: 0.01 },
      ],
      roles: { owner: ["owner@acme.test"], manager: ["manager@acme.test"] },
    });
    await expect(gateway.decide(infoRequest())).rejects.toThrow(/escalation chain of 2 tier\(s\) exhausted/);
    const escalations = (await readEvents(db.appSql, { workspaceId: WS, types: ["escalation.raised"], limit: 10 })).events;
    expect(escalations).toHaveLength(2);
  });

  it("a replayed ask resolves to the stored answer — restart-safe (the M2a pattern)", async () => {
    const { gateway, delivered } = harness();
    // The SAME request object replays (production: ctx.ask re-derives the same
    // id from run + ask name + question digest).
    const req = infoRequest();
    const first = gateway.decide(req);
    for (let i = 0; i < 100 && delivered.length === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const approvalId = (delivered[0] as Extract<DeliveryMessage, { kind: "approval.request" }>).approvalId;
    await gateway.submitDecision({ approvalId, decision: "answer", actor: "owner@acme.test", answer: "the answer", channel: "console" });
    expect(await first).toMatchObject({ decision: "answer", answer: "the answer" });
    // The replayed step re-ensures the SAME row and gets the stored answer — no re-ask.
    expect(await gateway.decide(req)).toMatchObject({ decision: "answer", answer: "the answer" });
  });
});
