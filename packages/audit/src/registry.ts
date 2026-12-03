// Event registry — the no-orphan mechanism (invariant 1) and the surface
// contract for check:surface in M2b (invariant 4).
// Every canonical event type is declared here with its zod payload schema,
// its producer(s), its consumer(s), and whether it must surface in the console.
import { z } from "zod";

/** Shared envelope fields for every audit event. */
const EnvelopeShape = {
  workspaceId: z.string().min(1),
  // Workspace-level events (e.g. config.changed) may omit task/run context.
  taskId: z.string().min(1).nullish(),
  runId: z.string().min(1).nullish(),
  // ISO-8601 timestamp; DB default now() when omitted.
  occurredAt: z.iso.datetime({ offset: true }).optional(),
};

const PayloadSchemas = {
  "task.intake": z.object({
    trigger: z.enum(["emailInbound", "webhook", "schedule", "manual"]),
    title: z.string().min(1),
    // The workflow the task dispatches to (M3): the live sampler and drift monitor
    // attribute runs per workflow through this field. Optional because the field
    // was added after the registry existed; intake copies it from the task payload.
    workflow: z.string().min(1).nullish(),
    // M4 case entity: a run may attach to a long-lived engagement (a case). The
    // caseId is a payload FIELD on the existing event — no new event type.
    // Producer: packages/runtime (intake copies payload.caseId).
    // Consumers: packages/memory (engagement-scoped record keeping),
    // apps/console#case-view (runs listed per case, projected from the log).
    caseId: z.string().min(1).nullish(),
  }),
  "task.state": z.object({
    from: z.string().min(1),
    to: z.string().min(1),
    reason: z.string().min(1),
  }),
  "step.checkpoint": z.object({
    stepId: z.string().min(1),
    name: z.string().min(1),
    status: z.enum(["started", "completed", "failed"]),
    // Completed steps carry their JSON-serializable result (M1c defineWorkflow) so
    // replay reconstructs not just the trajectory but the data each step produced.
    result: z.unknown().nullish(),
  }),
  "model.call": z.object({
    model: z.string().min(1),
    promptTokens: z.number().int().min(0),
    completionTokens: z.number().int().min(0),
    usdCost: z.number().min(0),
    policy: z.string().min(1),
  }),
  "tool.call": z.object({
    tool: z.string().min(1),
    riskLevel: z.enum(["read", "write", "consequential"]),
    argsDigest: z.string(),
    idempotencyKey: z.string().min(1).nullish(),
  }),
  "artifact.stored": z.object({
    artifactId: z.string().min(1),
    contentHash: z.string().min(1),
    contentType: z.string().min(1),
    bytes: z.number().int().min(0),
  }),
  "artifact.extracted": z.object({
    artifactId: z.string().min(1),
    extractor: z.string().min(1),
    outputRef: z.string().min(1),
  }),
  "approval.request": z.object({
    approvalId: z.string().min(1),
    tool: z.string().min(1),
    riskLevel: z.enum(["read", "write", "consequential"]).nullish(),
    summary: z.string().min(1),
    // M3.5: a request gains a kind. "info" = the run asks a question and waits
    // for a typed answer (askHuman); absent/null = "action" (M2a approve/reject).
    // Producer: packages/runtime ctx.ask. Consumers: packages/approval#gateway
    // (submitDecision kind validation, delivery wording), apps/console
    // #approvals-card (renders info requests as questions).
    kind: z.enum(["action", "info"]).nullish(),
    /** The question the owner must answer — info asks only. */
    question: z.string().min(1).nullish(),
    /** JSON-schema shape of the expected answer — info asks only; drives the console's answer affordance. */
    answerSchema: z.unknown().nullish(),
  }),
  "approval.decision": z.object({
    approvalId: z.string().min(1),
    // "answer" = the owner answered an info request (M3.5 askHuman).
    decision: z.enum(["approve", "reject", "modify", "answer"]),
    actor: z.string().min(1),
    edits: z.unknown().nullish(),
    // Where the decision arrived from (email, console, humanlayer) — part of the
    // audited attribution.
    channel: z.string().min(1),
    kind: z.enum(["action", "info"]).nullish(),
    /** The owner's typed answer to an info request — decision "answer" only. */
    answer: z.unknown().nullish(),
  }),
  "action.executed": z.object({
    action: z.string().min(1),
    target: z.string().min(1),
    approvalId: z.string().min(1).nullish(),
  }),
  "eval.verdict": z.object({
    grader: z.string().min(1),
    score: z.number().min(0).max(1),
    passed: z.boolean(),
    scenarioId: z.string().min(1).nullish(),
  }),
  "alert.raised": z.object({
    kind: z.string().min(1),
    severity: z.enum(["info", "warning", "critical"]),
    message: z.string().min(1),
    // What the alert is about — a workflow name, a budget scope. Drift/budget
    // cooldown keying is per scope, so one noisy workflow cannot silence
    // another's alerts.
    scope: z.string().min(1).nullish(),
  }),
  "escalation.raised": z.object({
    reason: z.string().min(1),
    attempt: z.number().int().min(1),
    notified: z.array(z.string().min(1)),
  }),
  "config.changed": z.object({
    path: z.string().min(1),
    layer: z.enum(["workspace", "workflow"]),
  }),
  "digest.emitted": z.object({
    periodStart: z.iso.datetime({ offset: true }),
    periodEnd: z.iso.datetime({ offset: true }),
    tasksProcessed: z.number().int().min(0),
    completed: z.number().int().min(0),
    escalated: z.number().int().min(0),
  }),
} as const;

export type AuditEventType = keyof typeof PayloadSchemas;

export type EventPayload<T extends AuditEventType> = z.infer<(typeof PayloadSchemas)[T]>;

/** A full audit event as accepted by the writer (DB assigns seq + event id). */
export interface AuditEventInput<T extends AuditEventType = AuditEventType> {
  type: T;
  payload: EventPayload<T>;
  workspaceId: string;
  taskId?: string | null;
  runId?: string | null;
  occurredAt?: string;
}

/** An event as returned by the reader/replay/export, with DB-assigned fields. */
export interface AuditEventRecord<T extends AuditEventType = AuditEventType> {
  seq: number;
  eventId: string;
  type: T;
  payload: EventPayload<T>;
  workspaceId: string;
  taskId: string | null;
  runId: string | null;
  occurredAt: string;
}

export type EventSurface = "public" | "internal";

/**
 * The event stream as a discriminated union. `AuditEventRecord`'s payload union
 * collapses because its `type` field spans all types; consumers that switch over
 * event types (graders, projections) re-establish discrimination through this
 * alias — one definition in the package that owns the registry.
 */
export type TypedAuditEvent = { [K in AuditEventType]: AuditEventRecord<K> }[AuditEventType];

/** Cast helper at the consumption boundary (runtime-identical; type-level only). */
export function asTypedEvents(events: readonly AuditEventRecord[]): readonly TypedAuditEvent[] {
  return events as readonly TypedAuditEvent[];
}

export interface EventRegistration {
  /** Modules that emit this event type. */
  producers: readonly string[];
  /** Modules/projections that consume this event type. */
  consumers: readonly string[];
  /** public: must surface in ≥1 console projection (M2b); internal: whitelisted. */
  surface: EventSurface;
}

/**
 * The canonical registry. An event type missing here cannot be written; a type here
 * without producer+consumer declarations fails check:wiring (invariant 1).
 * Producer module names marked "(M1b)"/"(M2a)" declare wiring that lands with those
 * milestones — declared now so the registry is complete from day one.
 */
export const EVENT_REGISTRY: Record<AuditEventType, EventRegistration> = {
  "task.intake": {
    producers: ["packages/runtime (intake, M1b)"],
    consumers: ["apps/console#queue-card (M2b)", "apps/console#daily-digest (M2b)", "packages/memory (case-scoped records, M4)", "apps/console#case-view (M4)"],
    surface: "public",
  },
  "task.state": {
    producers: ["packages/runtime (executor, M1b)"],
    consumers: ["apps/console#queue-card (M2b)", "apps/console#run-trace (M2b)"],
    surface: "public",
  },
  "step.checkpoint": {
    producers: ["packages/runtime (executor, M1b)"],
    consumers: ["apps/console#replay-player (M2b)", "apps/console#run-trace (M2b)"],
    surface: "public",
  },
  "model.call": {
    producers: ["packages/runtime (agent facade, M1b)"],
    consumers: ["apps/console#spend-card (M2b)", "packages/quality#drift-monitor (M3)", "apps/console#run-trace (M2b)"],
    surface: "public",
  },
  "tool.call": {
    producers: ["packages/runtime (agent facade, M1b)"],
    consumers: ["apps/console#run-trace (M2b)"],
    surface: "public",
  },
  "artifact.stored": {
    producers: ["packages/artifacts (store, M4)"],
    consumers: ["apps/console#run-trace (M2b)", "packages/artifacts (extraction pipeline resolves the hash reference, M4)"],
    surface: "public",
  },
  "artifact.extracted": {
    producers: ["packages/artifacts (extraction, M4)"],
    consumers: ["apps/console#run-trace (M2b)", "packages/quality#graders (M3)", "workflows/inbox-triage (extracted text feeds classification, M4)"],
    surface: "public",
  },
  "approval.request": {
    producers: ["packages/runtime (approval hook, M1b)", "packages/runtime (ctx.ask info requests, M3.5)"],
    consumers: ["packages/approval#gateway (M2a)", "apps/console#approvals-card (M2b)"],
    surface: "public",
  },
  "approval.decision": {
    producers: ["packages/approval (gateway, M2a)", "packages/approval (typed answers to info asks, M3.5)"],
    consumers: ["apps/console#approvals-card (M2b)", "packages/quality#protection-grader (M3)", "packages/runtime (ctx.ask resumes with the answer, M3.5)"],
    surface: "public",
  },
  "action.executed": {
    producers: ["packages/runtime (executor, M1b)"],
    consumers: ["apps/console#daily-digest (M2b)", "apps/console#run-trace (M2b)"],
    surface: "public",
  },
  "eval.verdict": {
    producers: ["packages/quality (live sampler, M3)", "packages/quality (harness, M3)"],
    consumers: ["packages/quality#drift-monitor (M3)", "apps/console#quality-card (M2b)"],
    surface: "public",
  },
  "alert.raised": {
    producers: ["packages/quality#drift-monitor (M3)", "packages/routing (budget monitor, M3)"],
    consumers: ["apps/console#quality-card (M2b)", "packages/approval#delivery (M2a)"],
    surface: "public",
  },
  "escalation.raised": {
    producers: ["packages/runtime (retry exhaustion, M1b)", "packages/approval (SLA breach, M2a)"],
    consumers: ["packages/approval#delivery (M2a)", "apps/console#queue-card (M2b)"],
    surface: "public",
  },
  "config.changed": {
    producers: ["packages/runtime (config wiring, M1b)"],
    consumers: ["apps/console#audit-explorer (M2b)"],
    surface: "public",
  },
  "digest.emitted": {
    producers: ["apps/inbox (digest workflow, M1c)"],
    consumers: ["packages/approval#delivery (M2a)", "apps/console#daily-digest (M2b)"],
    surface: "public",
  },
};

/** Validate one event input against its registered schema. Throws on unknown/malformed events. */
export function parseEventInput(input: AuditEventInput): { type: AuditEventType; payload: unknown; workspaceId: string; taskId: string | null; runId: string | null; occurredAt: string | undefined } {
  const payloadSchema = PayloadSchemas[input.type];
  if (!payloadSchema) {
    throw new Error(`audit: unknown event type "${input.type}" — every event type must be declared in EVENT_REGISTRY (invariant 1).`);
  }
  const payload = payloadSchema.parse(input.payload);
  const envelope = z.object(EnvelopeShape).parse({
    workspaceId: input.workspaceId,
    taskId: input.taskId ?? null,
    runId: input.runId ?? null,
    occurredAt: input.occurredAt,
  });
  return {
    type: input.type,
    payload,
    workspaceId: envelope.workspaceId,
    taskId: envelope.taskId ?? null,
    runId: envelope.runId ?? null,
    occurredAt: envelope.occurredAt,
  };
}

/** Validate a DB record against its registered schema (reader boundary). */
export function parseEventRecord(raw: {
  seq: number;
  eventId: string;
  workspaceId: string;
  taskId: string | null;
  runId: string | null;
  type: string;
  payload: unknown;
  occurredAt: string;
}): AuditEventRecord {
  const payloadSchema = PayloadSchemas[raw.type as AuditEventType];
  if (!payloadSchema) {
    throw new Error(`audit: stored event type "${raw.type}" is not in EVENT_REGISTRY — registry and log have diverged (invariant 1).`);
  }
  return {
    seq: raw.seq,
    eventId: raw.eventId,
    workspaceId: raw.workspaceId,
    taskId: raw.taskId,
    runId: raw.runId,
    type: raw.type as AuditEventType,
    payload: payloadSchema.parse(raw.payload),
    occurredAt: raw.occurredAt,
  } as AuditEventRecord;
}
