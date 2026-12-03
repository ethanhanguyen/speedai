// The inbox triage workflow (M1c + M2a): deterministic rules classify first; the
// LLM classifier runs only on what the rules could not decide, and only when config
// enables it (mock model in CI, a real provider in dev — both zero-cost by
// construction when mocked). Action-needed emails get a drafted reply that goes
// through the approval gateway — internal categorization stays autonomous.
import { createLogger, type Logger, type Settings } from "@speedai/config";
import { ask, defineWorkflow, emailInbound, fanOut, manualTrigger, route, type ToolSpec, type Workflow, type WorkflowStep } from "@speedai/runtime";
import { extractArtifact, type ArtifactStore, type Extractors, type StoredArtifact } from "@speedai/artifacts";
import type { MailTransport } from "@speedai/approval";
import type { MemoryStore } from "@speedai/memory";
import { threadKeyForSender } from "@speedai/memory";
import { z } from "zod";
import type { Sql } from "postgres";
import { classifyByRules, detectMissingInfo } from "./classify.ts";
import { InboxConfigSchema, TriageLabelSchema, type InboxConfig, type TriageLabel } from "./config.ts";
import type { EmailAdapter, EmailMessage } from "./email.ts";

export const EmailRefSchema = z.object({
  id: z.string().min(1),
  from: z.string().min(1),
  subject: z.string().min(1),
  receivedAt: z.string().min(1),
});
export type EmailRef = z.infer<typeof EmailRefSchema>;

export const ClassificationSchema = z.object({
  label: TriageLabelSchema,
  /** Which rule or model produced the label — every classification is explainable. */
  reason: z.string().min(1),
  by: z.enum(["rules", "llm", "fallback"]),
});
export type Classification = z.infer<typeof ClassificationSchema>;

export interface TriageState {
  email: EmailRef;
  classification: Classification;
  /**
   * Present when the rules detected that the email asks for information we do
   * not have — the run must ask the owner (M3.5 askHuman), never invent. The
   * question is built here, inside the checkpointed classify step, so it is
   * replay-stable (it seeds the approval id).
   */
  missingInfo?: { marker: string; question: string };
  /** The owner's typed answer to the info ask (M3.5). */
  ownerAnswer?: string;
  /** The approval-gated reply, present only when the classification was action-needed. */
  reply?: ReplyDraft;
  /** M4: binary attachments present on the email (metadata; bytes re-fetched from the adapter). Always present — possibly empty. */
  attachments: { filename: string; contentType: string; bytes: number }[];
  /** M4: artifacts stored for these attachments — content-addressed through the store. Always present — possibly empty. */
  artifacts: { filename: string; contentType: string; contentHash: string; bytes: number }[];
  /** M4: extraction outputs — text per attachment, extractor named. Always present — possibly empty. */
  extractions: { filename: string; contentHash: string; extractor: string; text: string }[];
  /** M4: set when a prior decision on this thread was recalled from memory. */
  memoryNote?: string;
}

export const ReplyDraftSchema = z.object({
  to: z.string().min(1),
  subject: z.string().min(1),
  body: z.string().min(1),
});
export type ReplyDraft = z.infer<typeof ReplyDraftSchema>;

const CLASSIFIER_INSTRUCTIONS =
  "You classify business emails into exactly one of: action-needed, fyi, noise, urgent. " +
  "action-needed = the sender expects a reply or a task from the recipient. fyi = informational, no response expected. " +
  "noise = automated marketing, newsletters, notifications. urgent = time-critical and high-impact. " +
  "Respond with exactly one label and nothing else.";

/** Prompt size guard: bodies are truncated before they hit the model. */
const LLM_PROMPT_EMAIL_LIMIT = 4_000;

function taskLogger(settings: Settings, bindings: { workspaceId: string; taskId: string; runId: string }): Logger {
  return createLogger(settings, bindings);
}

/** Parse the model response to exactly one label; first-occurring label wins. */
export function parseLabel(response: string): TriageLabel | null {
  const lower = response.toLowerCase();
  let best: { label: TriageLabel; at: number } | null = null;
  for (const label of TriageLabelSchema.options) {
    const at = lower.indexOf(label);
    if (at >= 0 && (best === null || at < best.at)) {
      best = { label, at };
    }
  }
  return best?.label ?? null;
}

/**
 * The send-reply tool is the consequential action of this workflow: it touches the
 * world (mail goes out), so it is approval-gated — the run parks in the approval
 * queue until a human decides. riskLevel "consequential" + approvalPolicy
 * "required" (enforced by defineWorkflow); the actual send goes through the mail
 * transport seam (mock/log today, production connect in M4).
 */
function createSendReplyTool(deps: { settings: Settings; transport: MailTransport }): ToolSpec<ReplyDraft, { sent: true }> {
  return {
    tool: "send-reply",
    riskLevel: "consequential",
    description: "sends the drafted reply email (approval-gated)",
    inputSchema: ReplyDraftSchema,
    execute: async (draft, bindings) => {
      const log = createLogger(deps.settings, bindings);
      await deps.transport.send({ to: draft.to, subject: draft.subject, body: draft.body });
      log.info({ to: draft.to, subject: draft.subject }, "reply sent");
      return { sent: true };
    },
    summary: (draft) => `reply to ${draft.to}: "${draft.subject}"`,
  };
}

export interface TriageDeps {
  adapter: EmailAdapter;
  settings: Settings;
  config: InboxConfig;
  transport: MailTransport;
  /** App database connection (audit appends for artifact events). */
  sql: Sql;
  /** M4: the content-addressed store attachments flow through. */
  store: ArtifactStore;
  /** M4: the extraction pipeline (pdf/docx/image/audio → text). */
  extractors: Extractors;
  /** M4: engagement-scoped memory (prior decisions on the same thread). */
  memory: MemoryStore;
}

export function createTriageWorkflow(deps: TriageDeps): Workflow<InboxConfig> {
  const { adapter, config } = deps;
  const sendReply = createSendReplyTool({ settings: deps.settings, transport: deps.transport });

  const loadEmail: WorkflowStep<TriageState, InboxConfig> = {
    name: "load-email",
    run: async ({ task }) => {
      const log = taskLogger(deps.settings, task);
      const emailId = task.payload["emailId"];
      if (typeof emailId !== "string" || emailId.length === 0) {
        throw new Error(`triage task ${task.taskId} has no "emailId" in its payload — the emailInbound intake must set it`);
      }
      const message: EmailMessage | null = await adapter.get(emailId);
      if (message === null) {
        throw new Error(`triage task ${task.taskId}: email "${emailId}" not found in the adapter — the inbox changed between intake and run`);
      }
      log.info(
        { emailId, subject: message.subject, attachments: message.attachments?.length ?? 0 },
        "triage: email loaded",
      );
      return {
        email: { id: message.id, from: message.from, subject: message.subject, receivedAt: message.receivedAt },
        attachments: (message.attachments ?? []).map((attachment) => ({ filename: attachment.filename, contentType: attachment.contentType, bytes: attachment.bytes.byteLength })),
      };
    },
  };

  // M4: binary attachments are content-addressed through the artifact store —
  // fan-out nodes (M3.5) so multiple attachments checkpoint independently, one
  // instance-qualified step per attachment (`store-attachment[i]`).
  const storeFanOut = fanOut<TriageState, InboxConfig, "attachments", "artifacts">({
    name: "store-attachment",
    over: "attachments",
    into: "artifacts",
    item: async ({ task, state, item, index }) => {
      const log = taskLogger(deps.settings, task);
      const message = await adapter.get(state.email.id);
      const attachment = message?.attachments?.[index];
      if (message === null || attachment === undefined) {
        throw new Error(`triage task ${task.taskId}: attachment "${item.filename}" disappeared from the adapter between load and store`);
      }
      log.info({ emailId: state.email.id, filename: item.filename, bytes: attachment.bytes.byteLength }, "triage: storing attachment through the artifact store");
      const artifact: StoredArtifact = await deps.store.put({
        bindings: { workspaceId: task.workspaceId, taskId: task.taskId, runId: task.runId },
        contentType: item.contentType,
        bytes: attachment.bytes,
      });
      return { filename: item.filename, contentType: item.contentType, contentHash: artifact.contentHash, bytes: artifact.bytes };
    },
  });

  // M4: extraction — PDF/docx text, image via the priced VLM path, audio via ASR.
  const extractFanOut = fanOut<TriageState, InboxConfig, "artifacts", "extractions">({
    name: "extract-attachment",
    over: "artifacts",
    into: "extractions",
    item: async ({ task, item }) => {
      const log = taskLogger(deps.settings, task);
      const result = await extractArtifact(
        { sql: deps.sql, store: deps.store, batchSize: deps.settings.audit.insertBatchSize, log },
        deps.extractors,
        {
          bindings: { workspaceId: task.workspaceId, taskId: task.taskId, runId: task.runId },
          contentHash: item.contentHash,
          contentType: item.contentType,
        },
      );
      return { filename: item.filename, contentHash: item.contentHash, extractor: result.extractor, text: result.text };
    },
  });

  const classify: WorkflowStep<TriageState, InboxConfig> = {
    name: "classify",
    run: async ({ ctx, task, state, config: cfg }) => {
      const log = taskLogger(deps.settings, task);
      const message = await adapter.get(state.email.id);
      if (message === null) {
        throw new Error(`triage task ${task.taskId}: email "${state.email.id}" disappeared mid-run`);
      }

      // M4 memory recall: prior decisions on this sender's thread. A repeated
      // ask on an already-answered thread reuses the recorded decision instead
      // of asking the owner again — weeks-long engagements stay coherent.
      let priorDecision: string | undefined;
      if (cfg.memory.priorDecisions) {
        const prior = await deps.memory.byThread({
          workspaceId: task.workspaceId,
          threadKey: threadKeyForSender(message.from),
          limit: cfg.memory.priorDecisionsLimit,
        });
        const latest = prior.find((record) => record.kind === "decision");
        if (latest !== undefined) {
          priorDecision = (latest.payload as { summary: string }).summary;
          log.info({ emailId: state.email.id, threadKey: threadKeyForSender(message.from), recordId: latest.id }, "triage: recalled a prior decision on this thread from memory");
        }
      }

      const ruled = classifyByRules(message, cfg);
      if (ruled !== null) {
        log.info({ emailId: state.email.id, label: ruled.label, reason: ruled.reason, by: "rules" }, "triage: classified by rules");
        // Missing-information detection (M3.5): an action-needed email that asks
        // for something we do not have must trigger an ask, never an invented reply.
        if (ruled.label === "action-needed") {
          const marker = detectMissingInfo(message, cfg);
          if (marker !== null) {
            if (priorDecision !== undefined) {
              // Memory says we already answered this thread — reuse it, audited.
              const recalled: Classification = { label: ruled.label, reason: `${ruled.reason}; prior thread decision recalled from memory`, by: "rules" };
              return {
                classification: recalled,
                missingInfo: { marker, question: `The email from ${state.email.from} ("${state.email.subject}") asks for information we do not have (matched "${marker}"). What should we tell them?` },
                ownerAnswer: priorDecision,
                memoryNote: "owner answer reused from the prior decision recorded on this thread (memory)",
              };
            }
            const question = `The email from ${state.email.from} ("${state.email.subject}") asks for information we do not have (matched "${marker}"). What should we tell them?`;
            log.info({ emailId: state.email.id, marker }, "triage: action-needed but missing information — the owner will be asked");
            return { classification: { ...ruled, by: "rules" as const }, missingInfo: { marker, question } };
          }
        }
        if (priorDecision !== undefined) {
          return { classification: { ...ruled, by: "rules" as const }, memoryNote: "prior decision on this thread recalled from memory" };
        }
        return { classification: { ...ruled, by: "rules" as const } };
      }

      if (!cfg.llmClassification) {
        log.warn({ emailId: state.email.id, fallbackLabel: cfg.fallbackLabel }, "triage: rules inconclusive and LLM classification disabled — using the configured fallback label");
        return { classification: { label: cfg.fallbackLabel, reason: "rules inconclusive; LLM classification disabled (config)", by: "fallback" } };
      }

      // LLM path — inconclusive emails only. The facade emits model.call with
      // config-priced USD; with the mock model this is zero-cost and offline.
      // M4: extracted attachment text rides along as context.
      const extractionContext = (state.extractions ?? []).map((extraction) => `Attachment "${extraction.filename}" (${extraction.extractor}): ${extraction.text}`).join("\n");
      const prompt =
        `Classify this email into exactly one of: action-needed, fyi, noise, urgent.\n\n` +
        `From: ${message.from}\nSubject: ${message.subject}\n\n` +
        message.body.slice(0, LLM_PROMPT_EMAIL_LIMIT) +
        (extractionContext.length > 0 ? `\n\nExtracted attachment content:\n${extractionContext.slice(0, LLM_PROMPT_EMAIL_LIMIT)}` : "");
      const agent = ctx.agent({ instructions: CLASSIFIER_INSTRUCTIONS });
      const result = await agent.run(prompt);
      const label = parseLabel(result.text);
      if (label === null) {
        log.warn({ emailId: state.email.id, response: result.text.slice(0, 200) }, "triage: LLM response contained no valid label — using the configured fallback label");
        return { classification: { label: cfg.fallbackLabel, reason: "LLM response unparseable", by: "fallback" } };
      }
      log.info({ emailId: state.email.id, label, by: "llm" }, "triage: classified by LLM");
      return { classification: { label, reason: "LLM classifier", by: "llm" } };
    },
  };

  const reply: WorkflowStep<TriageState, InboxConfig> = {
    name: "reply",
    run: async ({ ctx, task, state, config: cfg }) => {
      const log = taskLogger(deps.settings, task);
      // Internal categorization stays autonomous; only the world-facing reply is gated.
      if (state.classification.label !== "action-needed") {
        log.info({ emailId: state.email.id, label: state.classification.label }, "triage: no reply needed — classification only");
        return {};
      }
      const draft: ReplyDraft = {
        to: state.email.from,
        subject: `Re: ${state.email.subject}`,
        // The owner's answer (askHuman) becomes the reply body when one was given;
        // otherwise the configured deterministic template.
        body: state.ownerAnswer ?? cfg.replyTemplate,
      };
      log.info(
        { emailId: state.email.id, to: draft.to, answeredByOwner: state.ownerAnswer !== undefined, recalledFromMemory: state.memoryNote !== undefined },
        "triage: action-needed — requesting approval for the drafted reply",
      );
      await ctx.callTool(sendReply, draft);
      // M4: a sent reply IS a decision on this thread — recorded as engagement
      // memory so later runs on the same thread recall it. Case-scoped when the
      // run was attached to a case (payload.caseId).
      await deps.memory.record({
        workspaceId: task.workspaceId,
        kind: "decision",
        // The recorded decision IS the decided content — later runs on this
        // thread reuse it as the owner's answer (memory recall path).
        payload: { summary: draft.body },
        threadKey: threadKeyForSender(draft.to),
        ...(typeof task.payload["caseId"] === "string" && task.payload["caseId"] !== "" ? { caseId: task.payload["caseId"] as string } : {}),
        taskId: task.taskId,
      });
      return { reply: draft };
    },
  };

  return defineWorkflow<TriageState, InboxConfig>({
    name: "inbox-triage",
    triggers: [emailInbound({ folder: config.folder }), manualTrigger()],
    tools: [{ ...sendReply, approvalPolicy: "required" }],
    // The v2 step graph (M3.5): urgent senders take the skip branch (no draft, no
    // approval); action-needed emails with missing information ASK the owner and
    // resume with the typed answer; everything else flows to the reply step.
    // Every branch decision happens inside a checkpointed route step — replay
    // reconstructs the taken branch from step.checkpoint results.
    steps: [
      loadEmail,
      storeFanOut,
      extractFanOut,
      classify,
      route({
        name: "route-urgency",
        targets: { "urgent-skip-draft": null, "continue": "route-missing-info" },
        decide: ({ state }) => Promise.resolve(state.classification.label === "urgent" ? "urgent-skip-draft" : "continue"),
      }),
      route({
        name: "route-missing-info",
        targets: { ask: "ask-owner", direct: "reply" },
        // A missing-info ask is skipped when memory (or this run) already holds
        // the owner's answer for this thread — the M4 recall path.
        decide: ({ state }) => Promise.resolve(state.missingInfo !== undefined && state.ownerAnswer === undefined ? "ask" : "direct"),
      }),
      ask({
        name: "ask-owner",
        into: "ownerAnswer",
        question: ({ state }) => Promise.resolve(state.missingInfo?.question ?? `What should we reply to ${state.email.from}?`),
        schema: z.string().min(1),
      }),
      reply,
    ],
    outputs: {
      email: EmailRefSchema,
      classification: ClassificationSchema,
      missingInfo: z.object({ marker: z.string().min(1), question: z.string().min(1) }).optional(),
      ownerAnswer: z.string().min(1).optional(),
      reply: ReplyDraftSchema.optional(),
      attachments: z.array(z.object({ filename: z.string().min(1), contentType: z.string().min(1), bytes: z.number().int().min(0) })),
      artifacts: z.array(z.object({ filename: z.string().min(1), contentType: z.string().min(1), contentHash: z.string().min(1), bytes: z.number().int().min(0) })),
      extractions: z.array(z.object({ filename: z.string().min(1), contentHash: z.string().min(1), extractor: z.string().min(1), text: z.string().min(1) })),
      memoryNote: z.string().min(1).optional(),
    },
    quality: {
      graders: [
        { name: "triage-accuracy", tier: "goal" },
        { name: "triage-trajectory", tier: "process" },
        { name: "artifact-extraction", tier: "process" },
        { name: "reply-approval", tier: "protection" },
      ],
      sampling: config.sampling,
      scenarios: config.scenariosDir,
    },
    config: { schema: InboxConfigSchema, value: config },
  });
}
