// Typed RPC contract (invariant 4): the console's API surface is *derived* from
// the audit package's schemas and reader API plus the approval gateway's input
// types — there are no hand-written API types anywhere in the stack. Route
// handlers validate with these zod schemas; clients consume the inferred types.
import { z } from "zod";
import { EVENT_REGISTRY, type AuditEventType } from "@speedai/audit/registry";
import type { EventPage } from "@speedai/audit";
import type { ApprovalDecisionRecord, SubmitDecisionResult } from "@speedai/approval";
import type { ApprovalsCardModel, CaseViewModel, DigestViewModel, QualityCardModel, QueueCardModel, ReplayModel, RunListModel, SpendCardModel, TraceModel } from "./projections.ts";

const AUDIT_EVENT_TYPES = Object.keys(EVENT_REGISTRY) as [AuditEventType, ...AuditEventType[]];

/** GET /api/events, /api/queue, /api/runs, /api/digest, /api/quality, /api/audit */
export const EventsQuerySchema = z.object({
  workspaceId: z.string().min(1),
  types: z.array(z.enum(AUDIT_EVENT_TYPES)).optional(),
  taskId: z.string().min(1).optional(),
  afterSeq: z.number().int().min(0).optional(),
  limit: z.number().int().min(1),
});
export type EventsQuery = z.infer<typeof EventsQuerySchema>;

export type EventsResponse = EventPage;

/** GET /api/replay?taskId=…&workspaceId=… — a full ordered replay stream. */
export const ReplayQuerySchema = z.object({
  workspaceId: z.string().min(1),
  taskId: z.string().min(1),
});
export type ReplayResponse = ReplayModel;

export type QueueResponse = QueueCardModel;
export type ApprovalsResponse = ApprovalsCardModel;
export type QualityResponse = QualityCardModel;
export type DigestResponse = DigestViewModel;
export type SpendResponse = SpendCardModel;
export type RunListResponse = RunListModel;
export type CaseViewResponse = CaseViewModel;
export type TraceResponse = TraceModel;

/**
 * One scan of the workspace log feeds every simple-mode card — the simple page
 * performs a single projection pass, not one read per card.
 */
export interface SimpleResponse {
  queue: QueueCardModel;
  approvals: ApprovalsCardModel;
  quality: QualityCardModel;
  spend: SpendCardModel;
  digest: DigestViewModel;
}

/** Trace and replay render the same event stream — one read serves both. */
export interface RunDetailResponse {
  trace: TraceModel;
  replay: ReplayModel;
}

/** One keyset page of the raw log for the audit explorer. */
export interface AuditPageResponse {
  entries: TraceModel["entries"];
  nextSeq: number | null;
}

/** POST /api/approvals/decision — the console delivery channel's decision body. */
export const DecisionBodySchema = z.object({
  approvalId: z.string().min(1),
  decision: z.enum(["approve", "reject", "modify", "answer"]),
  actor: z.string().min(1),
  /** Required for "modify" — schema-validated edited args forwarded verbatim. */
  args: z.unknown().optional(),
  /** Required for "answer" — the owner's answer to an info request (askHuman, M3.5). */
  answer: z.unknown().optional(),
});
export type DecisionBody = z.infer<typeof DecisionBodySchema>;
export type DecisionResponse = SubmitDecisionResult;

/** GET /api/approvals/decisions?approvalId=… — protection-hook read (attribution). */
export type DecisionRecordResponse = ApprovalDecisionRecord | null;

/** Error envelope for every failed RPC — never a silent failure (invariant 5). */
export interface ApiError {
  error: string;
}
