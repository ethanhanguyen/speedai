// Tool execution path (M1b): every call audited; consequential calls additionally
// pass the approval gate (hook point stubbed until M2a) and run under an
// idempotency key (at-least-once delivery, execute-once).
import { randomUUID } from "node:crypto";
import type { AuditEventInput } from "@speedai/audit";
import type { Logger } from "@speedai/config";
import type { Sql } from "postgres";
import { z } from "zod";
import { emitEvent } from "./events.ts";
import { argsDigest, executeIdempotent, idempotencyKey } from "./idempotency.ts";
import type { RuntimeKnobs } from "./knobs.ts";

export type RiskLevel = "read" | "write" | "consequential";

export interface ToolSpec<TArgs = unknown, TOut = unknown> {
  tool: string;
  riskLevel: RiskLevel;
  description: string;
  inputSchema: z.ZodType<TArgs>;
  /** Audit bindings of the enclosing run — tools that emit their own events need them. */
  execute(args: TArgs, context: ToolRunContext): Promise<TOut>;
  /** Human-readable summary for the approval request; defaults to the args digest. */
  summary?(args: TArgs): string;
}

/** Workspace/task/run attribution of the run executing the tool. */
export interface ToolRunContext {
  workspaceId: string;
  taskId: string;
  runId: string;
}

export interface ApprovalRequest {
  approvalId: string;
  workspaceId: string;
  taskId: string;
  runId: string;
  tool: string;
  riskLevel: RiskLevel;
  summary: string;
}

export interface ApprovalDecision {
  decision: "approve" | "reject" | "modify";
  actor: string;
}

export interface ApprovalGate {
  decide(request: ApprovalRequest): Promise<ApprovalDecision>;
}

/**
 * Thrown when an approval gate rejects a consequential tool call. The AI SDK loop
 * captures tool-execute throws as tool-error parts (the model may adapt to them);
 * the facade detects this class after the loop and rethrows it — a rejected
 * consequential action must end the run, never pass silently (invariant 5).
 */
export class ToolGateRejectionError extends Error {
  readonly tool: string;
  readonly actor: string;
  constructor(tool: string, actor: string, approvalId: string) {
    super(`tool "${tool}" was rejected by ${actor} (approval ${approvalId})`);
    this.tool = tool;
    this.actor = actor;
  }
}

/**
 * M1b stub at the prompt-mandated hook point: approves everything and logs the
 * decision (no silent gating). M2a replaces this with the persistent approval
 * gateway; the call sites and the audit events around them stay identical.
 */
export function autoApproveGate(log: Logger): ApprovalGate {
  return {
    async decide(request) {
      log.info({ approvalId: request.approvalId, tool: request.tool }, "approval gate: auto-approved (stub — M2a replaces)");
      return { decision: "approve", actor: "auto-approval-stub" };
    },
  };
}

export interface ToolCallDeps {
  sql: Sql;
  knobs: RuntimeKnobs;
  log: Logger;
  gate: ApprovalGate;
  bindings: { workspaceId: string; taskId: string; runId: string };
}

export async function callTool<TArgs, TOut>(deps: ToolCallDeps, spec: ToolSpec<TArgs, TOut>, args: unknown): Promise<TOut> {
  const parsed = spec.inputSchema.safeParse(args);
  if (!parsed.success) {
    throw new Error(`tool "${spec.tool}": args failed schema validation — ${parsed.error.message}`);
  }
  const digest = argsDigest(args);
  const { workspaceId, taskId, runId } = deps.bindings;
  const emit = (type: AuditEventInput["type"], payload: unknown) =>
    emitEvent(deps.sql, deps.knobs.audit.batchSize, deps.log, {
      type,
      payload: payload as never,
      workspaceId,
      taskId,
      runId,
    });

  if (spec.riskLevel !== "consequential") {
    await emit("tool.call", { tool: spec.tool, riskLevel: spec.riskLevel, argsDigest: digest, idempotencyKey: null });
    deps.log.info({ tool: spec.tool, riskLevel: spec.riskLevel }, "tool call");
    return spec.execute(parsed.data, deps.bindings);
  }

  // Consequential path: audited call → audited approval request → gate →
  // idempotent execution → audited action record.
  const key = idempotencyKey(spec.tool, digest);
  const summary = spec.summary?.(parsed.data) ?? digest;
  await emit("tool.call", { tool: spec.tool, riskLevel: spec.riskLevel, argsDigest: digest, idempotencyKey: key });
  const approvalId = randomUUID();
  await emit("approval.request", { approvalId, tool: spec.tool, riskLevel: spec.riskLevel, summary });
  const decision = await deps.gate.decide({ approvalId, workspaceId, taskId, runId, tool: spec.tool, riskLevel: spec.riskLevel, summary });
  if (decision.decision === "reject") {
    deps.log.warn({ tool: spec.tool, actor: decision.actor, approvalId }, "tool call rejected by approval gate — run cannot proceed");
    throw new ToolGateRejectionError(spec.tool, decision.actor, approvalId);
  }
  if (decision.decision === "modify") {
    throw new Error(`tool "${spec.tool}": modify decisions are applied by the approval gateway (M2a), not by the runtime`);
  }
  const result = await executeIdempotent(
    deps.sql,
    { workspaceId, key, tool: spec.tool, log: deps.log },
    () => spec.execute(parsed.data, deps.bindings),
  );
  await emit("action.executed", { action: spec.tool, target: digest, approvalId });
  return result;
}
