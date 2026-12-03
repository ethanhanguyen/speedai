// Console projections as pure functions over audit events (invariant 2: the
// console reads the log — it never re-derives state from other tables, never
// keeps a parallel state store). Every card's view model is built here, typed,
// and unit-testable without a browser.
import type { AuditEventRecord, AuditEventType } from "@speedai/audit";

/**
 * The audit event stream as a properly discriminated union (the exported
 * `AuditEventRecord` collapses the payload union because its `type` field is the
 * full union). Every projection switches over this, so a new event type is a
 * compile error until a projection describes it — no silent divergence.
 */
export type TypedAuditEvent = { [K in AuditEventType]: AuditEventRecord<K> }[AuditEventType];

/**
 * The reader returns `AuditEventRecord` with the payload union collapsed (its
 * `type` field is the full union, so narrowing cannot discriminate). At runtime
 * the two are identical — this cast re-establishes the discrimination the
 * generic default lost, once, at the projection boundary.
 */
function asTyped(events: readonly AuditEventRecord[]): readonly TypedAuditEvent[] {
  return events as readonly TypedAuditEvent[];
}

// ---------------------------------------------------------------- queue card (simple) --

/** Runtime task states as written by task.state events (packages/runtime). */
export type QueueTaskStatus = "queued" | "running" | "completed" | "escalated";

/** Business-language label per task state — no jargon reaches the owner (M2b gate). */
const STATUS_LABELS: Record<QueueTaskStatus, string> = {
  queued: "Waiting",
  running: "In progress",
  completed: "Done",
  escalated: "Needs attention",
};

export function statusLabel(status: QueueTaskStatus): string {
  return STATUS_LABELS[status];
}

export interface QueueTask {
  taskId: string;
  title: string;
  status: QueueTaskStatus;
  updatedAt: string;
  /** SLA/retry escalations raised against this task — surfaced, never silent. */
  escalations: number;
}

export interface QueueCardModel {
  tasks: QueueTask[];
}

const TASK_STATES: readonly string[] = ["queued", "running", "completed", "escalated"];

/** Build the simple-mode queue card from intake/state/escalation events only. */
export function buildQueueCard(events: readonly AuditEventRecord[]): QueueCardModel {
  const tasks = new Map<string, QueueTask>();
  for (const event of asTyped(events)) {
    if (event.taskId === null) {
      continue;
    }
    if (event.type === "task.intake") {
      tasks.set(event.taskId, {
        taskId: event.taskId,
        title: event.payload.title,
        status: "queued",
        updatedAt: event.occurredAt,
        escalations: 0,
      });
    } else if (event.type === "task.state" && (TASK_STATES as readonly string[]).includes(event.payload.to)) {
      const task = tasks.get(event.taskId);
      if (task !== undefined) {
        task.status = event.payload.to as QueueTaskStatus;
        task.updatedAt = event.occurredAt;
      }
    } else if (event.type === "escalation.raised") {
      const task = tasks.get(event.taskId);
      if (task !== undefined) {
        task.escalations += 1;
        task.updatedAt = event.occurredAt;
      }
    }
  }
  return { tasks: [...tasks.values()] };
}

// ---------------------------------------------------------------- approvals card (simple) --

export type ApprovalDecisionName = "approve" | "reject" | "modify" | "answer";

export interface ApprovalView {
  approvalId: string;
  taskId: string | null;
  runId: string | null;
  /** "info" = the owner is asked a question (askHuman); "action" = approve/reject. */
  kind: "action" | "info";
  tool: string;
  summary: string;
  /** The question to answer — info requests only; null for action approvals. */
  question: string | null;
  requestedAt: string;
  /** pending: requested, no decision event yet; decided: attribution attached. */
  status: "pending" | "decided";
  decision: {
    decision: ApprovalDecisionName;
    actor: string;
    channel: string;
    decidedAt: string;
  } | null;
}

export interface ApprovalsCardModel {
  pending: ApprovalView[];
  decided: ApprovalView[];
}

/** Build the approvals card: open requests minus decisions, straight from the log. */
export function buildApprovalsCard(events: readonly AuditEventRecord[]): ApprovalsCardModel {
  const approvals = new Map<string, ApprovalView>();
  for (const event of asTyped(events)) {
    if (event.type === "approval.request") {
      const payload = event.payload;
      approvals.set(event.payload.approvalId, {
        approvalId: event.payload.approvalId,
        taskId: event.taskId,
        runId: event.runId,
        // Legacy events predate kind — they are action approvals (M2a).
        kind: payload.kind ?? "action",
        tool: payload.tool,
        summary: payload.summary,
        question: payload.question ?? null,
        requestedAt: event.occurredAt,
        status: "pending",
        decision: null,
      });
    } else if (event.type === "approval.decision") {
      const approval = approvals.get(event.payload.approvalId);
      const view: ApprovalView = approval ?? {
        approvalId: event.payload.approvalId,
        taskId: event.taskId,
        runId: event.runId,
        kind: event.payload.kind ?? "action",
        tool: "(request not in scanned window)",
        summary: "(request not in scanned window)",
        question: null,
        requestedAt: event.occurredAt,
        status: "decided",
        decision: null,
      };
      view.status = "decided";
      view.decision = {
        decision: event.payload.decision,
        actor: event.payload.actor,
        channel: event.payload.channel,
        decidedAt: event.occurredAt,
      };
      approvals.set(event.payload.approvalId, view);
    }
  }
  const all = [...approvals.values()];
  return {
    pending: all.filter((approval) => approval.status === "pending"),
    decided: all.filter((approval) => approval.status === "decided"),
  };
}

// ---------------------------------------------------------------- quality card (simple) --

export interface QualityCardModel {
  /** Sampled verdicts so far (M3 live sampler is the producer — placeholder until then). */
  verdicts: number;
  passed: number;
  /** pass rate in [0,1]; null while no verdicts exist — the card shows its empty state. */
  accuracy: number | null;
  alerts: { kind: string; severity: string; message: string; occurredAt: string }[];
}

/** Build the quality card: sampled accuracy + raised alerts from the log. */
export function buildQualityCard(events: readonly AuditEventRecord[]): QualityCardModel {
  let verdicts = 0;
  let passed = 0;
  const alerts: QualityCardModel["alerts"] = [];
  for (const event of asTyped(events)) {
    if (event.type === "eval.verdict") {
      verdicts += 1;
      if (event.payload.passed) {
        passed += 1;
      }
    } else if (event.type === "alert.raised") {
      alerts.push({ kind: event.payload.kind, severity: event.payload.severity, message: event.payload.message, occurredAt: event.occurredAt });
    }
  }
  return { verdicts, passed, accuracy: verdicts === 0 ? null : passed / verdicts, alerts };
}

// ---------------------------------------------------------------- digest view (simple) --

export interface DigestEntry {
  taskId: string;
  periodStart: string;
  periodEnd: string;
  tasksProcessed: number;
  completed: number;
  escalated: number;
  occurredAt: string;
  /** Consequential actions reported in the digest window (action.executed events). */
  actions: { action: string; target: string }[];
}

export interface DigestViewModel {
  digests: DigestEntry[];
}

/** Build the digest view: emitted digests, newest first, with their window actions. */
export function buildDigestView(events: readonly AuditEventRecord[]): DigestViewModel {
  const digests: DigestEntry[] = [];
  for (const event of asTyped(events)) {
    if (event.type === "digest.emitted") {
      digests.push({ taskId: event.taskId ?? "(no task)", ...event.payload, occurredAt: event.occurredAt, actions: [] });
    }
  }
  for (const event of asTyped(events)) {
    if (event.type === "action.executed") {
      // Attach to the newest digest whose window contains the action.
      const occurred = Date.parse(event.occurredAt);
      const host = digests
        .filter((digest) => Date.parse(digest.periodStart) <= occurred && occurred <= Date.parse(digest.periodEnd))
        .at(-1);
      host?.actions.push({ action: event.payload.action, target: event.payload.target });
    }
  }
  return { digests: digests.reverse() };
}

// ---------------------------------------------------------------- run list (power) --

export interface RunSummary {
  taskId: string;
  title: string;
  trigger: string;
  status: QueueTaskStatus;
  startedAt: string;
  updatedAt: string;
  escalations: number;
}

export interface RunListModel {
  runs: RunSummary[];
}

/** Build the power-mode run list from the same log the simple queue card uses. */
export function buildRunList(events: readonly AuditEventRecord[]): RunListModel {
  const { tasks } = buildQueueCard(events);
  const triggers = new Map<string, string>();
  for (const event of asTyped(events)) {
    if (event.type === "task.intake" && event.taskId !== null) {
      triggers.set(event.taskId, event.payload.trigger);
    }
  }
  return {
    runs: tasks.map((task) => ({
      taskId: task.taskId,
      title: task.title,
      trigger: triggers.get(task.taskId) ?? "(unknown)",
      status: task.status,
      startedAt: task.updatedAt,
      updatedAt: task.updatedAt,
      escalations: task.escalations,
    })),
  };
}

// ---------------------------------------------------------------- trace + replay (power) --

export interface TraceEntry {
  seq: number;
  type: AuditEventType;
  occurredAt: string;
  /** Human-readable one-liner derived from the typed payload — rendering, not re-derivation. */
  summary: string;
  /** Full typed payload for detail views (no information is dropped). */
  payload: unknown;
}

export interface TraceModel {
  taskId: string;
  entries: TraceEntry[];
}

// Display precision for USD cost in trace summaries — presentation formatting,
// not a domain threshold (costs themselves come from the versioned price table).
const USD_DISPLAY_DECIMALS = 4;

/** One-line summary per event type — the trace vocabulary of the log. */
export function describeEvent(event: TypedAuditEvent): string {
  switch (event.type) {
    case "task.intake":
      return `Task received via ${event.payload.trigger}: ${event.payload.title}`;
    case "task.state":
      return `Status ${event.payload.from} → ${event.payload.to} (${event.payload.reason})`;
    case "step.checkpoint":
      return `Step "${event.payload.name}" ${event.payload.status}`;
    case "model.call":
      return `Model ${event.payload.model} · ${String(event.payload.promptTokens)}+${String(event.payload.completionTokens)} tokens · $${event.payload.usdCost.toFixed(USD_DISPLAY_DECIMALS)} · policy ${event.payload.policy}`;
    case "tool.call":
      return `Tool ${event.payload.tool} (${event.payload.riskLevel})${event.payload.idempotencyKey === undefined || event.payload.idempotencyKey === null ? "" : ` · idempotency ${event.payload.idempotencyKey}`}`;
    case "artifact.stored":
      return `Artifact stored ${event.payload.artifactId} (${event.payload.contentType}, ${String(event.payload.bytes)} bytes)`;
    case "artifact.extracted":
      return `Artifact ${event.payload.artifactId} extracted via ${event.payload.extractor}`;
    case "approval.request":
      return `Approval requested: ${event.payload.tool} — ${event.payload.summary}`;
    case "approval.decision":
      return `Approval ${event.payload.decision} by ${event.payload.actor} via ${event.payload.channel}`;
    case "action.executed":
      return `Action executed: ${event.payload.action} → ${event.payload.target}`;
    case "eval.verdict":
      return `Eval ${event.payload.grader}: ${event.payload.passed ? "pass" : "fail"} (score ${String(event.payload.score)})`;
    case "alert.raised":
      return `Alert (${event.payload.severity}): ${event.payload.kind} — ${event.payload.message}`;
    case "escalation.raised":
      return `Escalation (attempt ${String(event.payload.attempt)}): ${event.payload.reason}`;
    case "config.changed":
      return `Config changed: ${event.payload.path} (${event.payload.layer})`;
    case "digest.emitted":
      return `Digest emitted for ${event.payload.periodStart} → ${event.payload.periodEnd}`;
  }
}

/** Build the trace viewer model from an ordered event page. */
export function buildTrace(taskId: string, events: readonly AuditEventRecord[]): TraceModel {
  return {
    taskId,
    entries: asTyped(events).map((event) => ({
      seq: event.seq,
      type: event.type,
      occurredAt: event.occurredAt,
      summary: describeEvent(event),
      payload: event.payload,
    })),
  };
}

export interface ReplayStep {
  index: number;
  entry: TraceEntry;
}

export interface ReplayModel {
  taskId: string;
  title: string | null;
  steps: ReplayStep[];
}

/** Build the replay player: the full ordered event stream of one task. */
export function buildReplay(events: readonly AuditEventRecord[]): ReplayModel {
  const typed = asTyped(events);
  const intake = typed.find((event) => event.type === "task.intake");
  const title = intake !== undefined && intake.type === "task.intake" ? intake.payload.title : null;
  const trace = buildTrace(typed[0]?.taskId ?? "", events);
  return {
    taskId: trace.taskId,
    title,
    steps: trace.entries.map((entry, index) => ({ index, entry })),
  };
}

// ---------------------------------------------------------------- case view (power, M4) --

export interface CaseRun {
  taskId: string;
  title: string;
  status: QueueTaskStatus;
  updatedAt: string;
}

export interface CaseView {
  caseId: string;
  runs: CaseRun[];
}

export interface CaseViewModel {
  cases: CaseView[];
}

/**
 * Build the case view: runs grouped by the case they attach to, straight from
 * task.intake payloads (the caseId is a payload field — no new event type) and
 * the same task.state transitions the queue card reads. The console never
 * re-derives case membership from any other table (invariant 2).
 */
export function buildCaseView(events: readonly AuditEventRecord[]): CaseViewModel {
  const caseOfTask = new Map<string, string>();
  for (const event of asTyped(events)) {
    if (event.type === "task.intake" && event.taskId !== null && event.payload.caseId !== undefined && event.payload.caseId !== null) {
      caseOfTask.set(event.taskId, event.payload.caseId);
    }
  }
  const { tasks } = buildQueueCard(events);
  const cases = new Map<string, CaseView>();
  for (const task of tasks) {
    const caseId = caseOfTask.get(task.taskId);
    if (caseId === undefined) {
      continue;
    }
    const entry = cases.get(caseId) ?? { caseId, runs: [] };
    entry.runs.push({ taskId: task.taskId, title: task.title, status: task.status, updatedAt: task.updatedAt });
    cases.set(caseId, entry);
  }
  return { cases: [...cases.values()] };
}

// ---------------------------------------------------------------- spend card (simple, M3) --

export interface SpendByDay {
  /** UTC calendar day (YYYY-MM-DD) the model calls occurred on. */
  day: string;
  usd: number;
}

export interface SpendByModel {
  model: string;
  calls: number;
  usd: number;
}

export interface SpendCardModel {
  /** Total USD spend across the scanned window. */
  totalUsd: number;
  /** USD per UTC day, oldest first — the trendline the owner sees. */
  byDay: SpendByDay[];
  /** USD and call count per model — the routing story in one row per model. */
  byModel: SpendByModel[];
}

/** Length of the YYYY-MM-DD prefix of an ISO-8601 timestamp — day bucketing for the spend trendline. */
const ISO_DATE_PREFIX_LENGTH = 10;

/** Build the spend card: model.call rollups straight from the log (no parallel state). */
export function buildSpendCard(events: readonly AuditEventRecord[]): SpendCardModel {
  const byDay = new Map<string, number>();
  const byModel = new Map<string, { calls: number; usd: number }>();
  let totalUsd = 0;
  for (const event of asTyped(events)) {
    if (event.type !== "model.call") {
      continue;
    }
    totalUsd += event.payload.usdCost;
    const day = event.occurredAt.slice(0, ISO_DATE_PREFIX_LENGTH);
    byDay.set(day, (byDay.get(day) ?? 0) + event.payload.usdCost);
    const model = byModel.get(event.payload.model) ?? { calls: 0, usd: 0 };
    model.calls += 1;
    model.usd += event.payload.usdCost;
    byModel.set(event.payload.model, model);
  }
  return {
    totalUsd,
    byDay: [...byDay.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, usd]) => ({ day, usd })),
    byModel: [...byModel.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([model, stats]) => ({ model, ...stats })),
  };
}
