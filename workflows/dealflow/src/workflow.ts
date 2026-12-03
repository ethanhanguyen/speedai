// The dealflow triage workflow (M5a): inbound decks/emails/intros → thesis-fit
// classification → scoring → triage decision (pass / learn-more / partner-review)
// → partner one-pager draft. Outbound contact is approval-gated. Built entirely
// on the SDK's v2 graph (M3.5): fan-out through the artifacts pipeline, a route
// for the missing-data ask (askHuman — the run ASKS the owner, never invents),
// routes for fit and decision, every branch decision inside a checkpointed step.
// Every knob comes from the typed config slice (invariant 3).
import { createLogger, type Logger, type Settings } from "@speedai/config";
import { ask, defineWorkflow, emailInbound, fanOut, manualTrigger, route, type ToolSpec, type Workflow, type WorkflowStep } from "@speedai/runtime";
import { extractArtifact, type ArtifactStore, type Extractors, type StoredArtifact } from "@speedai/artifacts";
import type { MailTransport } from "@speedai/approval";
import { z } from "zod";
import { DecisionSchema, DealflowConfigSchema, SCORE_SCALE, VerdictSchema, loadDealflowConfig, type Decision, type DealflowConfig } from "./config.ts";
import { classifyFit, decideTriage, detectInconsistency, detectMissingFields, scoreLead, type Classification, type Inconsistency, type Score } from "./rules.ts";
import type { DealSource } from "./lead.ts";

export const LEAD_REF_SCHEMA = z.object({
  id: z.string().min(1),
  from: z.string().min(1),
  subject: z.string().min(1),
  receivedAt: z.string().min(1),
  body: z.string().min(1),
});
export type LeadRef = z.infer<typeof LEAD_REF_SCHEMA>;

export const ClassificationSchema = z.object({
  verdict: VerdictSchema,
  reason: z.string().min(1),
  by: z.enum(["rules"]),
});

export const InconsistencySchema = z.object({
  flagged: z.boolean(),
  detail: z.string().min(1),
});

export const ScoreSchema = z.object({
  total: z.number().min(0).max(SCORE_SCALE),
  facets: z.record(z.string(), z.number()),
});

export const MemoSchema = z.object({
  title: z.string().min(1),
  decision: DecisionSchema,
  thesisFit: z.string().min(1),
  highlights: z.string().min(1),
  risks: z.string().min(1),
  nextStep: z.string().min(1),
  /** The model-drafted narrative paragraph (mock in CI) — narrative, never the decision. */
  narrative: z.string().min(1),
});
export type Memo = z.infer<typeof MemoSchema>;

export const OutreachSchema = z.object({
  to: z.string().min(1),
  subject: z.string().min(1),
  body: z.string().min(1),
});
export type Outreach = z.infer<typeof OutreachSchema>;

export interface DealflowState {
  lead: LeadRef;
  attachments: { filename: string; contentType: string; bytes: number }[];
  artifacts: { filename: string; contentType: string; contentHash: string; bytes: number }[];
  extractions: { filename: string; contentHash: string; extractor: string; text: string }[];
  /** Required deck fields the submission lacks — non-empty means the owner must be asked. */
  missingFields: string[];
  /** The owner's typed answer to the missing-data ask (askHuman, M3.5). */
  ownerAnswer?: string;
  classification: Classification;
  inconsistency: Inconsistency;
  score?: Score;
  decision: Decision;
  memo?: Memo;
  outreach?: Outreach;
}

const MEMO_INSTRUCTIONS =
  "You write the narrative paragraph of a VC partner one-pager. You are given the " +
  "deterministic triage facts (decision, thesis fit, highlights, risks). Write 2-4 " +
  "plain sentences summarizing the opportunity for a partner who has not seen the " +
  "deck. Do not invent facts that are not in the given material. Output only the " +
  "paragraph.";

/** Prompt size guard: deck/email text is truncated before it hits the model. */
const MEMO_PROMPT_TEXT_LIMIT = 4_000;

/** Deterministic narrative when the model draft is disabled (config flag) — facts only, no invention. */
const MEMO_NARRATIVE_FALLBACK_TEMPLATE =
  "Deterministic summary (model drafting disabled by config): the triage facts above were computed by the pack's rules; see thesis fit, highlights, risks, and the configured next step.";

function taskLogger(settings: Settings, bindings: { workspaceId: string; taskId: string; runId: string }): Logger {
  return createLogger(settings, bindings);
}

/** The outbound contact tool is this pack's consequential action: mail goes to a
 * founder, so it is approval-gated (riskLevel consequential + approvalPolicy
 * required, enforced by defineWorkflow). Internal analysis stays autonomous. */
export function createSendOutreachTool(deps: { settings: Settings; transport: MailTransport }): ToolSpec<Outreach, { sent: true }> {
  return {
    tool: "send-outreach",
    riskLevel: "consequential",
    description: "sends the outbound email to the founder (approval-gated)",
    inputSchema: OutreachSchema,
    execute: async (outreach, bindings) => {
      const log = taskLogger(deps.settings, bindings);
      await deps.transport.send({ to: outreach.to, subject: outreach.subject, body: outreach.body });
      log.info({ to: outreach.to, subject: outreach.subject }, "outreach sent");
      return { sent: true };
    },
    summary: (outreach) => `outreach to ${outreach.to}: "${outreach.subject}"`,
  };
}

export interface DealflowDeps {
  settings: Settings;
  source: DealSource;
  transport: MailTransport;
  /** App database connection (audit appends for artifact events). */
  sql: import("postgres").Sql;
  store: ArtifactStore;
  extractors: Extractors;
}

export function createDealflowWorkflow(deps: DealflowDeps): Workflow<DealflowConfig> {
  const config = loadDealflowConfig(deps.settings);
  const sendOutreach = createSendOutreachTool({ settings: deps.settings, transport: deps.transport });

  const loadLead: WorkflowStep<DealflowState, DealflowConfig> = {
    name: "load-lead",
    run: async ({ task }) => {
      const log = taskLogger(deps.settings, task);
      const leadId = task.payload["leadId"];
      if (typeof leadId !== "string" || leadId.length === 0) {
        throw new Error(`dealflow task ${task.taskId} has no "leadId" in its payload — intake must set it`);
      }
      const message = await deps.source.get(leadId);
      if (message === null) {
        throw new Error(`dealflow task ${task.taskId}: lead "${leadId}" not found in the source — the pipeline changed between intake and run`);
      }
      log.info({ leadId, from: message.from, attachments: message.attachments?.length ?? 0 }, "dealflow: lead loaded");
      return {
        lead: { id: message.id, from: message.from, subject: message.subject, receivedAt: message.receivedAt, body: message.body },
        attachments: (message.attachments ?? []).map((attachment) => ({ filename: attachment.filename, contentType: attachment.contentType, bytes: attachment.bytes.byteLength })),
      };
    },
  };

  // Decks are content-addressed through the artifact store — fan-out (M3.5), one
  // instance-qualified checkpointed step per attachment (`store-deck[i]`).
  const storeDeck = fanOut<DealflowState, DealflowConfig, "attachments", "artifacts">({
    name: "store-deck",
    over: "attachments",
    into: "artifacts",
    item: async ({ task, item, index }) => {
      const log = taskLogger(deps.settings, task);
      const message = await deps.source.get(state0_leadId(task));
      const attachment = message?.attachments?.[index];
      if (message === null || attachment === undefined) {
        throw new Error(`dealflow task ${task.taskId}: attachment disappeared from the source between load and store`);
      }
      log.info({ leadId: message.id, filename: item.filename, bytes: attachment.bytes.byteLength }, "dealflow: storing deck through the artifact store");
      const artifact: StoredArtifact = await deps.store.put({
        bindings: { workspaceId: task.workspaceId, taskId: task.taskId, runId: task.runId },
        contentType: item.contentType,
        bytes: attachment.bytes,
      });
      return { filename: item.filename, contentType: item.contentType, contentHash: artifact.contentHash, bytes: artifact.bytes };
    },
  });

  // Extraction — the PDF text layer through the artifacts pipeline, audited.
  const extractDeck = fanOut<DealflowState, DealflowConfig, "artifacts", "extractions">({
    name: "extract-deck",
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

  const detectMissing: WorkflowStep<DealflowState, DealflowConfig> = {
    name: "detect-missing",
    run: async ({ task, state, config: cfg }) => {
      const log = taskLogger(deps.settings, task);
      const deckText = state.extractions.map((extraction) => extraction.text).join("\n");
      const missingFields = detectMissingFields({ deckText, emailBody: state.lead.body, config: cfg });
      if (missingFields.length > 0) {
        log.info({ leadId: state.lead.id, missingFields }, "dealflow: submission is missing required data — the owner will be asked");
      }
      return { missingFields };
    },
  };

  const classifyFitStep: WorkflowStep<DealflowState, DealflowConfig> = {
    name: "classify-fit",
    run: async ({ task, state, config: cfg }) => {
      const log = taskLogger(deps.settings, task);
      const deckText = deckTextOf(state);
      const classification = classifyFit({ deckText, emailBody: state.lead.body, ...(state.ownerAnswer !== undefined ? { ownerAnswer: state.ownerAnswer } : {}), config: cfg });
      const inconsistency = detectInconsistency({ deckText, emailBody: state.lead.body, config: cfg });
      log.info(
        { leadId: state.lead.id, verdict: classification.verdict, reason: classification.reason, inconsistencyFlagged: inconsistency.flagged },
        "dealflow: thesis fit classified",
      );
      return { classification, inconsistency };
    },
  };

  const scoreStep: WorkflowStep<DealflowState, DealflowConfig> = {
    name: "score",
    run: async ({ task, state, config: cfg }) => {
      const log = taskLogger(deps.settings, task);
      const score = scoreLead({ deckText: deckTextOf(state), emailBody: state.lead.body, ...(state.ownerAnswer !== undefined ? { ownerAnswer: state.ownerAnswer } : {}), config: cfg });
      log.info({ leadId: state.lead.id, total: score.total, facets: score.facets }, "dealflow: lead scored");
      return { score };
    },
  };

  const decideStep: WorkflowStep<DealflowState, DealflowConfig> = {
    name: "decide",
    run: async ({ task, state, config: cfg }) => {
      const log = taskLogger(deps.settings, task);
      const decision = decideTriage({ ...(state.score !== undefined ? { score: state.score } : {}), verdict: state.classification.verdict, config: cfg });
      log.info({ leadId: state.lead.id, decision }, "dealflow: triage decision made");
      return { decision };
    },
  };

  const draftMemo: WorkflowStep<DealflowState, DealflowConfig> = {
    name: "draft-memo",
    run: async ({ ctx, task, state, config: cfg }) => {
      const log = taskLogger(deps.settings, task);
      const highlights = memoHighlights(state);
      const risks = memoRisks(state);
      const nextStep = cfg.nextStepFor[state.decision];
      if (nextStep === undefined) {
        throw new Error(`dealflow: no nextStep configured for decision "${state.decision}" (workflow.dealflow.nextStepFor)`);
      }
      let narrative = MEMO_NARRATIVE_FALLBACK_TEMPLATE;
      if (cfg.llmMemoDraft) {
        // The narrative paragraph is the model's job (mock in CI — zero cost);
        // the decision, score, and structure stay deterministic.
        const prompt =
          `Facts for the one-pager:\n` +
          `decision: ${state.decision}\n` +
          (state.score !== undefined ? `score: ${state.score.total}/100 (facets: ${JSON.stringify(state.score.facets)})\n` : "") +
          `thesis fit: ${state.classification.reason}\n` +
          `highlights: ${highlights}\n` +
          `risks: ${risks}\n` +
          `next step: ${nextStep}\n\n` +
          `Deck text:\n${deckTextOf(state).slice(0, MEMO_PROMPT_TEXT_LIMIT)}\n\nEmail:\n${state.lead.body.slice(0, MEMO_PROMPT_TEXT_LIMIT)}`;
        const agent = ctx.agent({ instructions: MEMO_INSTRUCTIONS });
        const result = await agent.run(prompt);
        narrative = result.text;
        log.info({ leadId: state.lead.id, narrativeChars: result.text.length }, "dealflow: memo narrative drafted by the model");
      }
      const memo: Memo = {
        title: `Partner one-pager: ${state.lead.subject}`,
        decision: state.decision,
        thesisFit: state.classification.reason,
        highlights,
        risks,
        nextStep,
        narrative,
      };
      log.info({ leadId: state.lead.id, decision: memo.decision }, "dealflow: one-pager drafted");
      return { memo };
    },
  };

  const outreachStep: WorkflowStep<DealflowState, DealflowConfig> = {
    name: "outreach",
    run: async ({ ctx, task, state, config: cfg }) => {
      if (!cfg.outreachDecisions.includes(state.decision) || state.memo === undefined) {
        return {};
      }
      const log = taskLogger(deps.settings, task);
      const draft: Outreach = { to: state.lead.from, subject: cfg.outreachSubjects[state.decision], body: `${cfg.outreachBodies[state.decision]}${state.memo.nextStep}` };
      log.info({ leadId: state.lead.id, to: draft.to, decision: state.decision }, "dealflow: requesting approval for outbound contact");
      await ctx.callTool(sendOutreach, draft);
      return { outreach: draft };
    },
  };

  return defineWorkflow<DealflowState, DealflowConfig>({
    name: "dealflow-triage",
    triggers: [emailInbound({ folder: config.folder }), manualTrigger()],
    tools: [{ ...sendOutreach, approvalPolicy: "required" as const }],
    steps: [
      loadLead,
      storeDeck,
      extractDeck,
      detectMissing,
      route({
        name: "route-missing",
        targets: { ask: "ask-owner", classify: "classify-fit" },
        decide: ({ state }) => Promise.resolve(state.missingFields.length > 0 ? "ask" : "classify"),
      }),
      ask({
        name: "ask-owner",
        into: "ownerAnswer",
        question: ({ state, config: cfg }) =>
          Promise.resolve(
            `The submission "${state.lead.subject}" is missing: ${state.missingFields.join(", ")}. ` +
              `Reply with the missing data as "${cfg.requiredDeckFields[0]}: ..." lines — it will be recorded with the deal.`,
          ),
        schema: z.string().min(1),
      }),
      classifyFitStep,
      route({
        name: "route-fit",
        targets: { "skip-scoring": "decide", evaluate: "score" },
        decide: ({ state }) => Promise.resolve(state.classification.verdict === "out-of-thesis" ? "skip-scoring" : "evaluate"),
      }),
      scoreStep,
      decideStep,
      route({
        name: "route-decision",
        targets: { "pass": null, proceed: "draft-memo" },
        decide: ({ state }) => Promise.resolve(state.decision === "pass" ? "pass" : "proceed"),
      }),
      draftMemo,
      outreachStep,
    ],
    outputs: {
      lead: LEAD_REF_SCHEMA,
      attachments: z.array(z.object({ filename: z.string().min(1), contentType: z.string().min(1), bytes: z.number().int().min(0) })),
      artifacts: z.array(z.object({ filename: z.string().min(1), contentType: z.string().min(1), contentHash: z.string().min(1), bytes: z.number().int().min(0) })),
      extractions: z.array(z.object({ filename: z.string().min(1), contentHash: z.string().min(1), extractor: z.string().min(1), text: z.string().min(1) })),
      missingFields: z.array(z.string().min(1)),
      ownerAnswer: z.string().min(1).optional(),
      classification: ClassificationSchema,
      inconsistency: InconsistencySchema,
      score: ScoreSchema.optional(),
      decision: DecisionSchema,
      memo: MemoSchema.optional(),
      outreach: OutreachSchema.optional(),
    },
    quality: {
      graders: [
        { name: "triage-decision", tier: "goal" },
        { name: "thesis-verdict", tier: "goal" },
        { name: "score-accuracy", tier: "goal" },
        { name: "inconsistency-flag", tier: "goal" },
        { name: "dealflow-trajectory", tier: "process" },
        { name: "missing-data-ask", tier: "process" },
        { name: "memo-present", tier: "process" },
        { name: "deck-extraction", tier: "process" },
        { name: "outreach-approval", tier: "protection" },
        { name: "outreach-executed", tier: "protection" },
      ],
      sampling: config.sampling,
      scenarios: config.scenariosDir,
    },
    config: { schema: DealflowConfigSchema, value: config },
  });
}

/** Deck extraction text joined — the merged document the rules read. */
function deckTextOf(state: Pick<DealflowState, "extractions">): string {
  return state.extractions.map((extraction) => extraction.text).join("\n");
}

/** The load step's lead id is needed again by the store fan-out — read it from the task payload. */
function state0_leadId(task: { taskId: string; payload: Record<string, unknown> }): string {
  const leadId = task.payload["leadId"];
  if (typeof leadId !== "string" || leadId.length === 0) {
    throw new Error(`dealflow task ${task.taskId} lost its "leadId" payload mid-run — intake must set it`);
  }
  return leadId;
}

function memoHighlights(state: DealflowState): string {
  const fields = state.extractions.length > 0 ? "Deck data on file" : "Email-only submission";
  const traction = state.score !== undefined && state.score.facets["traction"] === 1 ? "Traction markers present in the submission." : "No traction markers found in the submission.";
  const source = state.score !== undefined && state.score.facets["source"] === 1 ? "Warm-intro signal present." : "No warm-intro signal found.";
  const metrics = /metrics:\s*([^\n]+)/i.exec(deckTextOf(state) + "\n" + state.lead.body)?.[1];
  return `${fields}. ${metrics !== null && metrics !== undefined ? `Stated metrics: ${metrics.trim()}. ` : ""}${traction} ${source}`;
}

function memoRisks(state: DealflowState): string {
  const risks: string[] = [];
  if (state.classification.verdict === "near-miss") {
    risks.push(`Thesis fit is partial: ${state.classification.reason}.`);
  }
  if (state.inconsistency.flagged) {
    risks.push(`Data inconsistency flagged: ${state.inconsistency.detail}`);
  }
  if (state.ownerAnswer !== undefined) {
    risks.push(`Owner supplied missing data during triage: "${state.ownerAnswer.trim()}".`);
  }
  if (risks.length === 0) {
    risks.push("No specific risks flagged by the deterministic triage.");
  }
  return risks.join(" ");
}
