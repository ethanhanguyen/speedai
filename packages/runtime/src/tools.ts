// Tool execution path (M1b): every call audited; consequential calls additionally
// pass the approval gate (the M2a gateway implements this seam) and run under an
// idempotency key (at-least-once delivery, execute-once).
import type { AuditEventInput } from "@speedai/audit";
import type { Logger } from "@speedai/config";
import type { Sql } from "postgres";
import { z } from "zod";
import { emitEvent } from "./events.ts";
import { approvalIdFor, argsDigest, executeIdempotent, idempotencyKey } from "./idempotency.ts";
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
  /** Absent only for info asks (M3.5) — they carry a question, not an action. */
  riskLevel?: RiskLevel;
  summary: string;
  /**
   * M3.5 askHuman: "info" = the run asks a question and waits for a typed answer;
   * absent = "action" (the M2a approve/reject path — the gateway normalizes).
   */
  kind?: "action" | "info";
  /** The question the owner must answer — info asks only. */
  question?: string;
  /** JSON-schema shape of the expected answer — info asks only, for rendering + validation. */
  answerSchema?: unknown;
}

export interface ApprovalDecision {
  /** "answer" = the owner's typed answer to an info request (M3.5 askHuman). */
  decision: "approve" | "reject" | "modify" | "answer";
  actor: string;
  /**
   * Modified args (decision "modify" only): the human's edits, validated against
   * the tool's input schema by the runtime before execution. The gateway captures
   * the edits; the runtime stays the single executor (one implementation per concern).
   */
  args?: unknown;
  /** The owner's answer (decision "answer" only) — validated by the runtime's ask schema. */
  answer?: unknown;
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
 * The gate a runtime gets when none is configured. It fails the first consequential
 * tool call or info ask loudly with an actionable message — a default auto-approver
 * would be a silent bypass of the human gateway (invariant 5). Read/write tools
 * never consult the gate, so ungated runtimes keep working.
 */
export function missingApprovalGate(): ApprovalGate {
  return {
    async decide(request) {
      throw new Error(
        `"${request.tool}" needs a human decision (kind ${request.kind ?? "action"}), but no approval gate is configured — ` +
          `pass RuntimeOptions.gate (the @speedai/approval gateway, M2a); consequential actions and info asks must never proceed without a human (invariant 5)`,
      );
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
  // idempotent execution → audited action record. The approval id is derived from
  // (run, tool, args) so a step replay after a crash resolves to the SAME pending
  // approval — the human's decision survives the restart (M2a restart-safe resume).
  const key = idempotencyKey(spec.tool, digest);
  const summary = spec.summary?.(parsed.data) ?? digest;
  const approvalId = approvalIdFor(runId, spec.tool, digest);
  await emit("tool.call", { tool: spec.tool, riskLevel: spec.riskLevel, argsDigest: digest, idempotencyKey: key });
  await emit("approval.request", { approvalId, tool: spec.tool, riskLevel: spec.riskLevel, summary });
  const decision = await deps.gate.decide({ approvalId, workspaceId, taskId, runId, tool: spec.tool, riskLevel: spec.riskLevel, summary });
  if (decision.decision === "reject") {
    deps.log.warn({ tool: spec.tool, actor: decision.actor, approvalId }, "tool call rejected by approval gate — run cannot proceed");
    throw new ToolGateRejectionError(spec.tool, decision.actor, approvalId);
  }
  // "modify": the human's edits replace the args; they must still satisfy the
  // tool's schema — an invalid edit fails the run loudly instead of executing.
  let executedArgs = parsed.data;
  if (decision.decision === "modify") {
    const edited = spec.inputSchema.safeParse(decision.args);
    if (!edited.success) {
      deps.log.error({ tool: spec.tool, actor: decision.actor, approvalId, issues: edited.error.issues.length }, "modified args failed schema validation — run cannot proceed");
      throw new Error(`tool "${spec.tool}": args modified by ${decision.actor} (approval ${approvalId}) failed schema validation — ${edited.error.message}`);
    }
    executedArgs = edited.data;
    deps.log.info({ tool: spec.tool, actor: decision.actor, approvalId }, "tool args modified by approval decision — executing the edited args");
  }
  // The executed args (possibly edited) drive the idempotency key and the audited
  // action target, so the log records exactly what ran.
  const executedDigest = decision.decision === "modify" ? argsDigest(executedArgs) : digest;
  const executedKey = idempotencyKey(spec.tool, executedDigest);
  const result = await executeIdempotent(
    deps.sql,
    { workspaceId, key: executedKey, tool: spec.tool, log: deps.log },
    () => spec.execute(executedArgs, deps.bindings),
  );
  await emit("action.executed", { action: spec.tool, target: executedDigest, approvalId });
  return result;
}
