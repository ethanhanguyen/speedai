// Delivery layer (M2a): owner-facing message routing behind one interface.
// Channels are configured per workspace via settings.approval.enabledChannels;
// the structured log line is the always-on floor (invariant 5 — no silence).
// The console "channel" is the approval queue itself: the console approvals card
// (M2b) projects from approval.requests, so console delivery = the row exists.
// HumanLayer and email are adapters behind the same DeliveryChannel interface.
import { createLogger, type Logger, type Settings, type ApprovalChannel } from "@speedai/config";
import type { Sql } from "postgres";

export type DeliveryMessage =
  | {
      kind: "approval.request";
      workspaceId: string;
      taskId: string;
      runId: string;
      approvalId: string;
      tool: string;
      summary: string;
      respondWithinSeconds: number;
      /** M3.5: "info" = the owner is asked a question and must reply with the answer. */
      requestKind?: "action" | "info";
      /** The question to answer — info requests only. */
      question?: string;
    }
  | { kind: "escalation"; workspaceId: string; taskId: string; runId: string; reason: string }
  | {
      kind: "digest";
      workspaceId: string;
      periodStart: string;
      periodEnd: string;
      tasksProcessed: number;
      completed: number;
      escalated: number;
    }
  | { kind: "alert"; workspaceId: string; alertKind: string; severity: "info" | "warning" | "critical"; message: string };

export interface DeliveryChannel {
  readonly name: ApprovalChannel;
  send(message: DeliveryMessage): Promise<void>;
}

export interface DeliveryResult {
  /** Channels that actually accepted the message. */
  channels: string[];
}

export interface DeliveryOptions {
  /** Skip these channels — already-delivered channels on a replayed approval request. */
  except?: readonly string[];
}

export interface Delivery {
  send(message: DeliveryMessage, options?: DeliveryOptions): Promise<DeliveryResult>;
}

function messageLog(settings: Settings, message: DeliveryMessage): Logger {
  const bindings: { workspaceId: string; taskId?: string; runId?: string } = { workspaceId: message.workspaceId };
  if (message.kind === "approval.request" || message.kind === "escalation") {
    bindings.taskId = message.taskId;
    bindings.runId = message.runId;
  }
  return createLogger(settings, bindings);
}

/**
 * One delivery path for every owner-facing message. Only channels enabled in
 * settings.approval.enabledChannels receive messages (an enabled channel with no
 * implementation is a loud misconfiguration); every dispatch logs (the no-silence
 * floor); a failing channel is logged and skipped — the remaining channels deliver.
 */
export function createDelivery(deps: { settings: Settings; channels: readonly DeliveryChannel[] }): Delivery {
  const enabled = new Set(deps.settings.approval.enabledChannels);
  const byName = new Map(deps.channels.map((channel) => [channel.name, channel]));
  for (const name of enabled) {
    if (!byName.has(name)) {
      createLogger(deps.settings, { workspaceId: "approval-delivery" }).warn({ channel: name }, "delivery channel is enabled in config but no implementation was provided — it cannot deliver");
    }
  }
  const active = deps.channels.filter((channel) => enabled.has(channel.name));
  return {
    async send(message, options) {
      const log = messageLog(deps.settings, message);
      const skip = new Set(options?.except ?? []);
      const delivered: string[] = [];
      for (const channel of active) {
        if (skip.has(channel.name)) {
          continue;
        }
        try {
          await channel.send(message);
          delivered.push(channel.name);
        } catch (err) {
          log.error({ err, channel: channel.name, kind: message.kind }, "delivery channel failed — continuing with the remaining channels");
        }
      }
      log.info({ kind: message.kind, delivered }, "owner message dispatched");
      return { channels: delivered };
    },
  };
}

/** The console inbox IS the approval queue: the row's existence is the delivery. */
export function createConsoleInboxChannel(deps: { sql: Sql }): DeliveryChannel {
  return {
    name: "console",
    async send(message) {
      if (message.kind !== "approval.request") {
        return; // non-approval surfaces are log/audit projections the console reads directly
      }
      const rows = await deps.sql`SELECT 1 FROM approval.requests WHERE id = ${message.approvalId}`;
      if (rows.length === 0) {
        throw new Error(`console inbox channel: approval ${message.approvalId} has no queue row — the row must exist before delivery`);
      }
    },
  };
}

/** Minimal mail surface — packages/connect (M4) brings the production transport. */
export interface MailMessage {
  to: string;
  subject: string;
  body: string;
}

export interface MailTransport {
  send(message: MailMessage): Promise<void>;
}

/** Subject token every approval request carries; replies quote it back. */
export const APPROVAL_SUBJECT_TAG = "approval:";

function approvalRequestBody(message: Extract<DeliveryMessage, { kind: "approval.request" }>): string {
  if (message.requestKind === "info") {
    return (
      `Question: ${message.question ?? message.summary}\n\n` +
      `This run needs your answer before it can continue. Reply to this email with your answer ` +
      `(the first lines of your reply are taken as the answer). You have ${String(message.respondWithinSeconds)} seconds ` +
      `before this request escalates.\n\nApproval id: ${message.approvalId}`
    );
  }
  return (
    `Action needed: ${message.summary}\n\n` +
    `This needs your approval before it runs. Reply to this email with "approve" or "reject" ` +
    `(quote the subject so the approval id stays attached). You have ${String(message.respondWithinSeconds)} seconds ` +
    `before this request escalates.\n\nApproval id: ${message.approvalId}`
  );
}

function digestBody(message: Extract<DeliveryMessage, { kind: "digest" }>): string {
  return (
    `Period ${message.periodStart} → ${message.periodEnd}\n\n` +
    `Tasks processed: ${String(message.tasksProcessed)}\nCompleted: ${String(message.completed)}\nEscalated: ${String(message.escalated)}`
  );
}

/** Email delivery over any transport; owner replies land in the configured reply folder. */
export function createEmailChannel(deps: { transport: MailTransport; ownerAddress: string; replyFolder: string }): DeliveryChannel {
  return {
    name: "email",
    async send(message) {
      switch (message.kind) {
        case "approval.request":
          await deps.transport.send({
            to: deps.ownerAddress,
            subject: `[${APPROVAL_SUBJECT_TAG}${message.approvalId}] ${message.tool}: ${message.summary}`,
            body: approvalRequestBody(message),
          });
          return;
        case "escalation":
          await deps.transport.send({ to: deps.ownerAddress, subject: `[escalation] ${message.reason}`, body: message.reason });
          return;
        case "digest":
          await deps.transport.send({ to: deps.ownerAddress, subject: `[digest] ${message.periodStart} → ${message.periodEnd}`, body: digestBody(message) });
          return;
        case "alert":
          await deps.transport.send({ to: deps.ownerAddress, subject: `[alert:${message.severity}] ${message.alertKind}`, body: message.message });
          return;
      }
    },
  };
}

/** Fallback transport (invariant 5): logs the mail it would have sent. Never silent. */
export function createLogMailTransport(settings: Settings): MailTransport {
  return {
    async send(message) {
      createLogger(settings, { workspaceId: "approval-delivery" }).info({ to: message.to, subject: message.subject }, "email transport: message logged, not sent (no mail transport configured)");
    },
  };
}

/** Structural subset of the runtime's OwnerNotice — no runtime import needed. */
export interface OwnerNoticeLike {
  workspaceId: string;
  taskId: string;
  runId: string;
  reason: string;
  attempt: number;
}

/**
 * Adapter: the delivery layer doubles as the runtime's owner notifier, so
 * escalations flow through the same configured channels as approvals and digests.
 */
export function ownerNotifierFromDelivery(delivery: Delivery): { notify(notice: OwnerNoticeLike): Promise<{ channels: string[] }> } {
  return {
    async notify(notice) {
      const result = await delivery.send({
        kind: "escalation",
        workspaceId: notice.workspaceId,
        taskId: notice.taskId,
        runId: notice.runId,
        reason: notice.reason,
      });
      return { channels: result.channels };
    },
  };
}

/** Structural alert shape from the quality/routing monitors (M3) — no package imports needed. */
export interface OwnerAlertLike {
  kind: string;
  severity: "info" | "warning" | "critical";
  message: string;
  scope?: string | undefined;
}

/**
 * Adapter: drift and budget alerts (M3) ride the SAME delivery path as
 * approvals, escalations, and digests — one owner-facing message path
 * (delivery.ts contract), which is what discharges the registry's
 * alert.raised → packages/approval#delivery consumer.
 */
export function alertNotifierFromDelivery(delivery: Delivery): { notify(alert: OwnerAlertLike): Promise<{ channels: string[] }> } {
  return {
    async notify(alert) {
      const result = await delivery.send({
        kind: "alert",
        workspaceId: alert.scope ?? "system",
        alertKind: alert.kind,
        severity: alert.severity,
        message: alert.message,
      });
      return { channels: result.channels };
    },
  };
}

/** HumanLayer client seam — an HTTP implementation ships below; tests inject fakes. */
export interface HumanLayerClient {
  deliver(message: DeliveryMessage): Promise<void>;
}

export function createHumanLayerChannel(deps: { client: HumanLayerClient }): DeliveryChannel {
  return {
    name: "humanlayer",
    async send(message) {
      await deps.client.deliver(message);
    },
  };
}

type FetchImpl = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<Response>;

/**
 * HTTP HumanLayer client: POSTs the delivery message as JSON to the configured
 * base URL (settings.approval.humanlayer.baseUrl) with bearer auth. Non-2xx or
 * transport failures throw — the delivery layer logs and skips the channel.
 */
export function createHttpHumanLayerClient(deps: { baseUrl: string; apiKey: string; fetchImpl?: FetchImpl }): HumanLayerClient {
  const doFetch = deps.fetchImpl ?? fetch;
  return {
    async deliver(message) {
      const response = await doFetch(deps.baseUrl, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${deps.apiKey}` },
        body: JSON.stringify(message),
      });
      if (!response.ok) {
        throw new Error(`humanlayer delivery failed: HTTP ${String(response.status)} ${response.statusText}`);
      }
    },
  };
}

// ------------------------------------------------------- inbound email replies --

export type ParsedApprovalReply =
  | { ok: true; approvalId: string; decision: "approve" | "reject"; actor: string }
  /** M3.5: the reply body is the owner's answer — the gateway validates it against the request kind. */
  | { ok: true; approvalId: string; decision: "answer"; actor: string; answer: string }
  | { ok: false; reason: string }
  | null;

/**
 * Parse an owner's reply email. null = not an approval reply at all (no subject
 * tag); ok:false = reply-shaped but the decision keyword is unparseable. The
 * approval id travels in the quoted subject. A reply starting with approve/reject
 * is that decision; ANY other free text is treated as an ANSWER to an info
 * request (M3.5 askHuman) — the gateway rejects it loudly if the request was an
 * action approval, so a typo'd keyword can never approve an action silently.
 * Modify still needs structured args and belongs to the console/HumanLayer surfaces.
 */
export function parseApprovalReply(message: { from: string; subject: string; body: string }): ParsedApprovalReply {
  const bracket = message.subject.match(/\[approval:([^\]\s]+)\]/);
  const inline = message.subject.match(new RegExp(`${APPROVAL_SUBJECT_TAG}(apr_[0-9a-f]+)`));
  const approvalId = bracket?.[1] ?? inline?.[1];
  if (approvalId === undefined) {
    return null;
  }
  const firstLine = message.body
    .split("\n")
    .map((line) => line.trim().toLowerCase())
    .find((line) => line.length > 0);
  if (firstLine === undefined) {
    return { ok: false, reason: "reply body is empty — expected \"approve\", \"reject\", or your answer" };
  }
  if (firstLine.startsWith("approve")) {
    return { ok: true, approvalId, decision: "approve", actor: message.from };
  }
  if (firstLine.startsWith("reject")) {
    return { ok: true, approvalId, decision: "reject", actor: message.from };
  }
  const answer = message.body.trim();
  if (answer.length === 0) {
    return { ok: false, reason: "reply body is empty — expected \"approve\", \"reject\", or your answer" };
  }
  return { ok: true, approvalId, decision: "answer", actor: message.from, answer };
}
