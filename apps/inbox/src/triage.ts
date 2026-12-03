// The inbox triage workflow (M1c + M2a): deterministic rules classify first; the
// LLM classifier runs only on what the rules could not decide, and only when config
// enables it (mock model in CI, a real provider in dev — both zero-cost by
// construction when mocked). Action-needed emails get a drafted reply that goes
// through the approval gateway — internal categorization stays autonomous.
import { createLogger, type Logger, type Settings } from "@speedai/config";
import { ask, defineWorkflow, emailInbound, manualTrigger, route, type ToolSpec, type Workflow, type WorkflowStep } from "@speedai/runtime";
import type { MailTransport } from "@speedai/approval";
import { z } from "zod";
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

export function createTriageWorkflow(deps: { adapter: EmailAdapter; settings: Settings; config: InboxConfig; transport: MailTransport }): Workflow<InboxConfig> {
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
      log.info({ emailId, subject: message.subject }, "triage: email loaded");
      return { email: { id: message.id, from: message.from, subject: message.subject, receivedAt: message.receivedAt } };
    },
  };

  const classify: WorkflowStep<TriageState, InboxConfig> = {
    name: "classify",
    run: async ({ ctx, task, state, config: cfg }) => {
      const log = taskLogger(deps.settings, task);
      const message = await adapter.get(state.email.id);
      if (message === null) {
        throw new Error(`triage task ${task.taskId}: email "${state.email.id}" disappeared mid-run`);
      }

      const ruled = classifyByRules(message, cfg);
      if (ruled !== null) {
        log.info({ emailId: state.email.id, label: ruled.label, reason: ruled.reason, by: "rules" }, "triage: classified by rules");
        // Missing-information detection (M3.5): an action-needed email that asks
        // for something we do not have must trigger an ask, never an invented reply.
        if (ruled.label === "action-needed") {
          const marker = detectMissingInfo(message, cfg);
          if (marker !== null) {
            const question = `The email from ${state.email.from} ("${state.email.subject}") asks for information we do not have (matched "${marker}"). What should we tell them?`;
            log.info({ emailId: state.email.id, marker }, "triage: action-needed but missing information — the owner will be asked");
            return { classification: { ...ruled, by: "rules" }, missingInfo: { marker, question } };
          }
        }
        return { classification: { ...ruled, by: "rules" } };
      }

      if (!cfg.llmClassification) {
        log.warn({ emailId: state.email.id, fallbackLabel: cfg.fallbackLabel }, "triage: rules inconclusive and LLM classification disabled — using the configured fallback label");
        return { classification: { label: cfg.fallbackLabel, reason: "rules inconclusive; LLM classification disabled (config)", by: "fallback" } };
      }

      // LLM path — inconclusive emails only. The facade emits model.call with
      // config-priced USD; with the mock model this is zero-cost and offline.
      const prompt =
        `Classify this email into exactly one of: action-needed, fyi, noise, urgent.\n\n` +
        `From: ${message.from}\nSubject: ${message.subject}\n\n` +
        message.body.slice(0, LLM_PROMPT_EMAIL_LIMIT);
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
        { emailId: state.email.id, to: draft.to, answeredByOwner: state.ownerAnswer !== undefined },
        "triage: action-needed — requesting approval for the drafted reply",
      );
      await ctx.callTool(sendReply, draft);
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
      classify,
      route({
        name: "route-urgency",
        targets: { "urgent-skip-draft": null, "continue": "route-missing-info" },
        decide: ({ state }) => Promise.resolve(state.classification.label === "urgent" ? "urgent-skip-draft" : "continue"),
      }),
      route({
        name: "route-missing-info",
        targets: { ask: "ask-owner", direct: "reply" },
        decide: ({ state }) => Promise.resolve(state.missingInfo !== undefined ? "ask" : "direct"),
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
    },
    quality: {
      graders: [
        { name: "triage-accuracy", tier: "goal" },
        { name: "triage-trajectory", tier: "process" },
        { name: "reply-approval", tier: "protection" },
      ],
      sampling: config.sampling,
      scenarios: config.scenariosDir,
    },
    config: { schema: InboxConfigSchema, value: config },
  });
}
