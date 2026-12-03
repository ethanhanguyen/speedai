// The approval gateway (M2a): human approval as an operation, not a flag.
//
// Persistence: every request lands in approval.requests (DB, not memory) with a
// replay-stable id derived by the runtime from (run, tool, args) — a DBOS step
// replay after a crash re-ensures the SAME row, so the human's decision survives
// the restart and the run resumes instead of re-asking.
//
// SLA: the configured escalation chain is walked tier by tier inside the waiting
// step; each breach emits escalation.raised and notifies the next tier through the
// delivery layer. When the chain is exhausted the wait throws — the runtime's own
// escalation path (retry exhaustion → owners) closes the run. Every threshold
// comes from settings.approval (invariant 3).
//
// Decisions are append-only rows (INSERT/SELECT permission only) carrying actor,
// timestamp, channel, and any modified args — fully audited via approval.decision.
import { join } from "node:path";
import { runMigrations } from "@speedai/audit";
import { createLogger, type Logger, type Settings } from "@speedai/config";
import { emitEvent, type ApprovalDecision, type ApprovalRequest } from "@speedai/runtime";
import type { Sql } from "postgres";
import { parseApprovalReply } from "./delivery.ts";
import type { Delivery, DeliveryMessage } from "./delivery.ts";
import { APPROVAL_MIGRATION_FILES } from "./tables.ts";

/** Wait for a decision, then never get one: the step fails and the runtime escalates. */
export class ApprovalSlaExhaustedError extends Error {
  readonly approvalId: string;
  constructor(approvalId: string, chainLength: number) {
    super(`approval ${approvalId}: escalation chain of ${String(chainLength)} tier(s) exhausted with no decision — the run cannot proceed`);
    this.approvalId = approvalId;
  }
}

export interface ApprovalRequestRow {
  id: string;
  workspace_id: string;
  task_id: string;
  run_id: string;
  tool: string;
  risk_level: string | null;
  summary: string;
  status: string;
  requested_at: string;
  chain_index: number;
  delivered_channels: string[];
  /** M3.5: "action" (approve/reject) or "info" (askHuman — question + typed answer). */
  kind: string;
  question: string | null;
  answer_schema: unknown;
}

export interface ApprovalDecisionRecord {
  approvalId: string;
  workspaceId: string;
  /** "answer" = the owner's typed answer to an info request (M3.5). */
  decision: "approve" | "reject" | "modify" | "answer";
  actor: string;
  args: unknown;
  answer: unknown;
  channel: string;
  decidedAt: string;
}

export interface SubmitDecisionInput {
  approvalId: string;
  decision: "approve" | "reject" | "modify" | "answer";
  actor: string;
  /** Modified args — required for "modify", captured verbatim for the audit record. */
  args?: unknown;
  /** The owner's answer — required for "answer" (info asks), rejected otherwise. */
  answer?: unknown;
  channel: string;
}

export interface SubmitDecisionResult {
  applied: boolean;
  reason?: string;
}

export interface ApprovalGateway {
  /** The runtime's ApprovalGate seam: parks the run until a decision or SLA exhaustion. */
  decide(request: ApprovalRequest): Promise<ApprovalDecision>;
  /** Entry point for every delivery channel (email replies, console actions, HumanLayer). */
  submitDecision(input: SubmitDecisionInput): Promise<SubmitDecisionResult>;
  /** Protection hook (M3 consumes): the completed decision for an approval id, if any. */
  readDecision(approvalId: string): Promise<ApprovalDecisionRecord | null>;
}

/** Apply this package's own schema (mirror of audit's migrate()/runtime's start()). */
export function migrateApproval(sql: Sql): Promise<void> {
  return runMigrations(sql, {
    schema: "approval",
    ledgerTable: "migrations",
    dir: join(import.meta.dirname, "migrations"),
    files: APPROVAL_MIGRATION_FILES,
  });
}

const MS_PER_SECOND = 1_000;

export function createApprovalGateway(deps: { settings: Settings; sql: Sql; delivery: Delivery }): ApprovalGateway {
  const { settings, sql } = deps;
  const approval = settings.approval;
  const batchSize = settings.audit.insertBatchSize;

  if (Object.keys(approval.roles).length === 0) {
    createLogger(settings, { workspaceId: "approval-gateway" }).warn(
      "no approver roles configured — decisions from any actor are accepted and audited (v0 fail-open; configure settings.approval.roles)",
    );
  }
  const isAllowedActor = (actor: string): boolean => {
    const memberLists = Object.values(approval.roles);
    if (memberLists.length === 0) {
      return true;
    }
    return memberLists.some((members) => members.includes(actor));
  };

  const logFor = (bindings: { workspaceId: string; taskId?: string | null; runId?: string | null }): Logger => {
    const withTask: { workspaceId: string; taskId?: string; runId?: string } = { workspaceId: bindings.workspaceId };
    if (bindings.taskId !== null && bindings.taskId !== undefined) {
      withTask.taskId = bindings.taskId;
    }
    if (bindings.runId !== null && bindings.runId !== undefined) {
      withTask.runId = bindings.runId;
    }
    return createLogger(settings, withTask);
  };

  async function ensureRequest(request: ApprovalRequest): Promise<ApprovalRequestRow> {
    const kind = request.kind ?? "action";
    await sql`
      INSERT INTO approval.requests (id, workspace_id, task_id, run_id, tool, risk_level, summary, status, kind, question, answer_schema)
      VALUES (
        ${request.approvalId}, ${request.workspaceId}, ${request.taskId}, ${request.runId}, ${request.tool},
        ${request.riskLevel ?? null}, ${request.summary}, 'pending',
        ${kind}, ${request.question ?? null}, ${request.answerSchema === undefined ? null : sql.json(request.answerSchema as never)}
      )
      ON CONFLICT (id) DO NOTHING
    `;
    const rows = await sql`
      SELECT id, workspace_id, task_id, run_id, tool, risk_level, summary, status, requested_at, chain_index, delivered_channels, kind, question, answer_schema
      FROM approval.requests WHERE id = ${request.approvalId}
    `;
    return rows[0] as unknown as ApprovalRequestRow;
  }

  function decisionRecord(row: Record<string, unknown>): ApprovalDecisionRecord {
    return {
      approvalId: String(row.approval_id),
      workspaceId: String(row.workspace_id),
      decision: row.decision as ApprovalDecisionRecord["decision"],
      actor: String(row.actor),
      args: row.args,
      answer: row.answer,
      channel: String(row.channel),
      decidedAt: new Date(row.decided_at as string).toISOString(),
    };
  }

  async function readDecision(approvalId: string): Promise<ApprovalDecisionRecord | null> {
    const rows = await sql`
      SELECT approval_id, workspace_id, decision, actor, args, answer, channel, decided_at
      FROM approval.decisions WHERE approval_id = ${approvalId}
    `;
    const row = rows[0];
    return row === undefined ? null : decisionRecord(row as unknown as Record<string, unknown>);
  }

  function toGateDecision(record: ApprovalDecisionRecord): ApprovalDecision {
    // exactOptionalPropertyTypes: optional fields are set only when actually present.
    const decision: ApprovalDecision = { decision: record.decision, actor: record.actor };
    if (record.args !== null && record.args !== undefined) {
      decision.args = record.args;
    }
    if (record.answer !== null && record.answer !== undefined) {
      decision.answer = record.answer;
    }
    return decision;
  }

  async function deliverRequest(request: ApprovalRequest, row: ApprovalRequestRow): Promise<void> {
    const kind = row.kind === "info" ? "info" : "action";
    const message: DeliveryMessage = {
      kind: "approval.request",
      workspaceId: request.workspaceId,
      taskId: request.taskId,
      runId: request.runId,
      approvalId: request.approvalId,
      tool: request.tool,
      summary: request.summary,
      respondWithinSeconds: approval.escalationChain[0]?.waitSeconds ?? 0,
      // exactOptionalPropertyTypes: info-ask fields are set only when present.
      ...(kind === "info" ? { requestKind: "info" as const, question: row.question ?? request.summary } : {}),
    };
    // Delivery itself filters by enabledChannels; the except list makes replays
    // and re-entries skip channels that already accepted the request.
    const result = await deps.delivery.send(message, { except: row.delivered_channels });
    if (result.channels.length > 0) {
      await sql`UPDATE approval.requests SET delivered_channels = ${[...row.delivered_channels, ...result.channels]} WHERE id = ${row.id}`;
      logFor({ workspaceId: row.workspace_id, taskId: row.task_id, runId: row.run_id }).info({ approvalId: row.id, delivered: result.channels }, "approval request delivered to owner channels");
    }
  }

  async function escalateTier(row: ApprovalRequestRow, tierIndex: number): Promise<void> {
    const tier = approval.escalationChain[tierIndex];
    const next = approval.escalationChain[tierIndex + 1];
    const members = next === undefined ? [] : (approval.roles[next.role] ?? []);
    const reason =
      `approval ${row.id} (tool ${row.tool}) unanswered past tier ${String(tierIndex + 1)}/${String(approval.escalationChain.length)} ` +
      `(${String(tier?.waitSeconds ?? 0)}s on role ${tier?.role ?? "?"})` +
      (next === undefined ? " — escalation chain exhausted" : ` — escalating to role ${next.role}`);
    const log = logFor({ workspaceId: row.workspace_id, taskId: row.task_id, runId: row.run_id });
    // Emit first, then persist the tier bump: a crash between them re-emits the
    // escalation (at-least-once) rather than silently skipping a breach (invariant 5).
    await emitEvent(sql, batchSize, log, {
      type: "escalation.raised",
      workspaceId: row.workspace_id,
      taskId: row.task_id,
      runId: row.run_id,
      payload: { reason, attempt: tierIndex + 1, notified: members },
    });
    await deps.delivery.send({ kind: "escalation", workspaceId: row.workspace_id, taskId: row.task_id, runId: row.run_id, reason });
    await sql`UPDATE approval.requests SET chain_index = ${tierIndex + 1} WHERE id = ${row.id}`;
    log.warn({ approvalId: row.id, tier: tierIndex + 1, notified: members }, "approval SLA tier breached");
  }

  async function pollForDecision(approvalId: string, waitMs: number, log: Logger): Promise<ApprovalDecisionRecord | null> {
    const deadline = Date.now() + waitMs;
    for (;;) {
      const record = await readDecision(approvalId);
      if (record !== null) {
        log.info({ approvalId, decision: record.decision, actor: record.actor, channel: record.channel }, "approval decision arrived — resuming the run");
        return record;
      }
      if (Date.now() >= deadline) {
        return null;
      }
      await sleep(settings.approval.pollIntervalMs);
    }
  }

  return {
    async decide(request) {
      const row = await ensureRequest(request);
      const log = logFor({ workspaceId: row.workspace_id, taskId: row.task_id, runId: row.run_id });
      if (row.status === "decided") {
        const record = await readDecision(row.id);
        if (record !== null) {
          log.info({ approvalId: row.id }, "approval already decided — returning the stored decision (replayed step)");
          return toGateDecision(record);
        }
        throw new Error(`approval ${row.id}: status is 'decided' but no decision record exists — data integrity violation`);
      }
      await deliverRequest(request, row);
      const chain = approval.escalationChain;
      for (let tier = row.chain_index; ; tier += 1) {
        if (tier >= chain.length) {
          log.error({ approvalId: row.id }, "approval SLA chain exhausted — failing the step so the runtime escalates the run");
          throw new ApprovalSlaExhaustedError(row.id, chain.length);
        }
        const waitMs = (chain[tier]?.waitSeconds ?? 0) * MS_PER_SECOND;
        const decided = await pollForDecision(row.id, waitMs, log);
        if (decided !== null) {
          return toGateDecision(decided);
        }
        await escalateTier(row, tier);
      }
    },

    async submitDecision(input) {
      const rows = await sql`
        SELECT id, workspace_id, task_id, run_id, tool, status, kind
        FROM approval.requests WHERE id = ${input.approvalId}
      `;
      const row = rows[0] as unknown as Pick<ApprovalRequestRow, "id" | "workspace_id" | "task_id" | "run_id" | "tool" | "status" | "kind"> | undefined;
      if (row === undefined) {
        logFor({ workspaceId: "approval-gateway" }).warn({ approvalId: input.approvalId }, "decision arrived for an unknown approval id — ignoring");
        return { applied: false, reason: "unknown approval id" };
      }
      const log = logFor({ workspaceId: row.workspace_id, taskId: row.task_id, runId: row.run_id });
      if (row.status === "decided") {
        log.info({ approvalId: row.id }, "approval already decided — ignoring redelivered decision");
        return { applied: false, reason: "already decided" };
      }
      if (!isAllowedActor(input.actor)) {
        log.warn({ approvalId: row.id, actor: input.actor }, "decision rejected: actor is not in any configured approver role");
        return { applied: false, reason: "actor not in any approver role" };
      }
      if (input.decision === "modify" && input.args === undefined) {
        log.warn({ approvalId: row.id, actor: input.actor }, "modify decision without args rejected — edits are required for a modify");
        return { applied: false, reason: "modify decision requires args" };
      }
      // Info asks (M3.5) accept ONLY answers; action approvals accept ONLY
      // approve/reject/modify — the wrong kind fails loudly instead of silently
      // answering an action or approving a question.
      const requestKind = row.kind === "info" ? "info" : "action";
      if (input.decision === "answer" && requestKind !== "info") {
        log.warn({ approvalId: row.id, actor: input.actor, requestKind }, "answer submitted for a non-info request — rejected");
        return { applied: false, reason: "this request is an action approval, not a question — reply approve or reject" };
      }
      if (input.decision !== "answer" && requestKind === "info") {
        log.warn({ approvalId: row.id, actor: input.actor, requestKind, decision: input.decision }, "approve/reject submitted for an info request — rejected");
        return { applied: false, reason: "this request is a question — reply with your answer" };
      }
      if (input.decision === "answer" && (input.answer === undefined || typeof input.answer !== "string" || input.answer.trim().length === 0)) {
        log.warn({ approvalId: row.id, actor: input.actor }, "answer decision without a non-empty answer rejected");
        return { applied: false, reason: "an answer decision requires a non-empty answer" };
      }
      if (typeof input.answer === "string" && input.answer.length > approval.answerMaxChars) {
        log.warn({ approvalId: row.id, actor: input.actor, length: input.answer.length, limit: approval.answerMaxChars }, "answer exceeds the configured length limit — rejected");
        return { applied: false, reason: `answer exceeds the ${String(approval.answerMaxChars)}-character limit` };
      }
      const argsJson = input.args === undefined ? null : input.args;
      const answerJson = input.decision === "answer" ? input.answer : null;
      try {
        await sql`
          INSERT INTO approval.decisions (approval_id, workspace_id, decision, actor, args, answer, channel)
          VALUES (${input.approvalId}, ${row.workspace_id}, ${input.decision}, ${input.actor}, ${sql.json(argsJson as never)}, ${sql.json(answerJson as never)}, ${input.channel})
        `;
      } catch (err) {
        log.warn({ err, approvalId: row.id }, "decision insert raced an existing record — treating as redelivery");
        return { applied: false, reason: "already decided" };
      }
      await emitEvent(sql, batchSize, log, {
        type: "approval.decision",
        workspaceId: row.workspace_id,
        taskId: row.task_id,
        runId: row.run_id,
        payload: {
          approvalId: input.approvalId,
          decision: input.decision,
          actor: input.actor,
          edits: argsJson,
          channel: input.channel,
          kind: requestKind,
          answer: answerJson,
        },
      });
      await sql`UPDATE approval.requests SET status = 'decided' WHERE id = ${row.id} AND status = 'pending'`;
      log.info({ approvalId: row.id, decision: input.decision, actor: input.actor, channel: input.channel }, "approval decision recorded");
      return { applied: true };
    },

    readDecision,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Process one inbound email as a potential approval reply (the email channel's
 * receive path). Non-reply mail is skipped (debug); reply-shaped mail with an
 * unparseable decision is warned and dropped. The actor is the sender address.
 */
export async function processApprovalReply(
  deps: { gateway: ApprovalGateway; log: Logger },
  message: { from: string; subject: string; body: string },
): Promise<SubmitDecisionResult> {
  const parsed = parseApprovalReply(message);
  if (parsed === null) {
    deps.log.debug({ from: message.from, subject: message.subject }, "email is not an approval reply — skipping");
    return { applied: false, reason: "not an approval reply" };
  }
  if (!parsed.ok) {
    deps.log.warn({ from: message.from, subject: message.subject, reason: parsed.reason }, "approval reply could not be parsed — dropped");
    return { applied: false, reason: parsed.reason };
  }
  return deps.gateway.submitDecision({
    approvalId: parsed.approvalId,
    decision: parsed.decision,
    actor: parsed.actor,
    // exactOptionalPropertyTypes: the answer travels only on answer decisions.
    ...(parsed.decision === "answer" ? { answer: parsed.answer } : {}),
    channel: "email",
  });
}
