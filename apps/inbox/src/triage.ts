// The inbox triage workflow (M1c): the vertical slice that proves the spine.
// Deterministic rules classify first; the LLM classifier runs only on what the
// rules could not decide, and only when config enables it (mock model in CI,
// a real provider in dev — both zero-cost by construction when mocked).
import { createLogger, type Logger, type Settings } from "@speedai/config";
import { defineWorkflow, emailInbound, manualTrigger, type Workflow, type WorkflowStep } from "@speedai/runtime";
import { z } from "zod";
import { classifyByRules } from "./classify.ts";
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
}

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

export function createTriageWorkflow(deps: { adapter: EmailAdapter; settings: Settings; config: InboxConfig }): Workflow<InboxConfig> {
  const { adapter, config } = deps;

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

  return defineWorkflow<TriageState, InboxConfig>({
    name: "inbox-triage",
    triggers: [emailInbound({ folder: config.folder }), manualTrigger()],
    tools: [],
    steps: [loadEmail, classify],
    outputs: { email: EmailRefSchema, classification: ClassificationSchema },
    quality: {
      graders: [{ name: "triage-accuracy", tier: "goal" }],
      sampling: config.sampling,
      scenarios: config.scenariosDir,
    },
    config: { schema: InboxConfigSchema, value: config },
  });
}
