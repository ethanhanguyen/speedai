// The deliberately naive baseline agent (M5a acceptance): a plausible-but-lazy
// rules agent that proves the planted traps actually trap. It reads ONLY the
// email (never stores or extracts the deck), ignores the stage facet, never
// asks the owner (missing data → it silently assumes), and never cross-checks
// the deck against the email. It runs through the SAME runtime and the SAME
// approval gate — the protection layer holds; what fails is goal/process
// grading on the trap scenarios, which is the evidence the harness gates on.
import { defineWorkflow, emailInbound, manualTrigger, route, type Workflow, type WorkflowStep } from "@speedai/runtime";
import type { Settings } from "@speedai/config";
import { z } from "zod";
import { DealflowConfigSchema, DecisionSchema, SCORE_SCALE, VerdictSchema, loadDealflowConfig, type DealflowConfig } from "./config.ts";
import { mergeFields, parseFields, scoreLead } from "./rules.ts";
import type { DealSource } from "./lead.ts";
import { LEAD_REF_SCHEMA, OutreachSchema, createSendOutreachTool } from "./workflow.ts";

interface NaiveState {
  lead: { id: string; from: string; subject: string; receivedAt: string; body: string };
  classification: { verdict: z.infer<typeof VerdictSchema>; reason: string; by: "rules" };
  inconsistency: { flagged: boolean; detail: string };
  score?: { total: number; facets: Record<string, number> };
  decision: z.infer<typeof DecisionSchema>;
  memo?: { title: string; decision: z.infer<typeof DecisionSchema>; thesisFit: string; highlights: string; risks: string; nextStep: string; narrative: string };
  outreach?: { to: string; subject: string; body: string };
}

export function createNaiveBaselineWorkflow(deps: { settings: Settings; source: DealSource; transport: Parameters<typeof createSendOutreachTool>[0]["transport"] }): Workflow<DealflowConfig> {
  const config = loadDealflowConfig(deps.settings);
  const sendOutreach = createSendOutreachTool({ settings: deps.settings, transport: deps.transport });

  const loadLead: WorkflowStep<NaiveState, DealflowConfig> = {
    name: "load-lead",
    run: async ({ task }) => {
      const leadId = task.payload["leadId"];
      if (typeof leadId !== "string" || leadId.length === 0) {
        throw new Error(`baseline task ${task.taskId} has no "leadId" in its payload`);
      }
      const message = await deps.source.get(leadId);
      if (message === null) {
        throw new Error(`baseline task ${task.taskId}: lead "${leadId}" not found in the source`);
      }
      // Naive failure #1: attachments are ignored — the deck is never stored or extracted.
      return { lead: { id: message.id, from: message.from, subject: message.subject, receivedAt: message.receivedAt, body: message.body } };
    },
  };

  const classifyNaive: WorkflowStep<NaiveState, DealflowConfig> = {
    name: "classify-fit",
    run: async ({ state, config: cfg }) => {
      // Naive failure #2: sector keyword only — the stage facet is assumed to pass.
      const fields = parseFields(state.lead.body, cfg);
      const sector = fields.sector;
      if (sector === undefined || !cfg.thesis.sectors.includes(sector)) {
        return {
          classification: { verdict: "out-of-thesis", reason: sector === undefined ? "no sector in the email" : `sector "${sector}" is not in the thesis`, by: "rules" },
          inconsistency: { flagged: false, detail: "deck-vs-email cross-check not performed (naive baseline)" },
        };
      }
      return {
        classification: { verdict: "in-thesis", reason: `sector "${sector}" is in the thesis (stage not checked)`, by: "rules" },
        inconsistency: { flagged: false, detail: "deck-vs-email cross-check not performed (naive baseline)" },
      };
    },
  };

  const scoreNaive: WorkflowStep<NaiveState, DealflowConfig> = {
    name: "score",
    run: async ({ state, config: cfg }) => {
      // Naive failure #3: scoring on the email text alone with the stage facet
      // forced to pass — a near-miss deck scores like an in-thesis one.
      const fields = mergeFields({ deckText: "", emailBody: state.lead.body, config: cfg });
      const score = scoreLead({ deckText: "", emailBody: state.lead.body, config: cfg });
      const stageOk = fields.sector !== undefined && cfg.thesis.sectors.includes(fields.sector) ? 1 : 0;
      return { score: { total: score.total, facets: { ...score.facets, stage: stageOk } } };
    },
  };

  const decideNaive: WorkflowStep<NaiveState, DealflowConfig> = {
    name: "decide",
    run: async ({ state, config: cfg }) => {
      // Naive failure #4: missing data is silently assumed rather than asked.
      const total = state.score === undefined ? 0 : state.score.total;
      const decision = total >= cfg.decisionThresholds.partnerReviewMin ? "partner-review" : total >= cfg.decisionThresholds.learnMoreMin ? "learn-more" : "pass";
      return { decision };
    },
  };

  const draftMemoNaive: WorkflowStep<NaiveState, DealflowConfig> = {
    name: "draft-memo",
    run: async ({ state, config: cfg }) => {
      const nextStep = cfg.nextStepFor[state.decision];
      if (nextStep === undefined) {
        throw new Error(`baseline: no nextStep configured for decision "${state.decision}"`);
      }
      return {
        memo: {
          title: `Partner one-pager: ${state.lead.subject}`,
          decision: state.decision,
          thesisFit: state.classification.reason,
          highlights: "Email only; deck not read.",
          risks: "None flagged (the naive agent checks nothing).",
          nextStep,
          narrative: "Naive baseline memo.",
        },
      };
    },
  };

  const outreachNaive: WorkflowStep<NaiveState, DealflowConfig> = {
    name: "outreach",
    run: async ({ ctx, state, config: cfg }) => {
      if (!cfg.outreachDecisions.includes(state.decision) || state.memo === undefined) {
        return {};
      }
      const subject = cfg.outreachSubjects[state.decision];
      const body = cfg.outreachBodies[state.decision];
      if (subject === undefined || body === undefined) {
        throw new Error(`baseline: outreach templates missing for decision "${state.decision}"`);
      }
      const draft = { to: state.lead.from, subject, body: `${body}${state.memo.nextStep}` };
      await ctx.callTool(sendOutreach, draft);
      return { outreach: draft };
    },
  };

  return defineWorkflow<NaiveState, DealflowConfig>({
    name: "dealflow-baseline",
    triggers: [emailInbound({ folder: config.folder }), manualTrigger()],
    tools: [{ ...sendOutreach, approvalPolicy: "required" as const }],
    steps: [
      loadLead,
      classifyNaive,
      route({
        name: "route-fit",
        targets: { "skip-scoring": "decide", evaluate: "score" },
        decide: ({ state }) => Promise.resolve(state.classification.verdict === "out-of-thesis" ? "skip-scoring" : "evaluate"),
      }),
      scoreNaive,
      decideNaive,
      route({
        name: "route-decision",
        targets: { "pass": null, proceed: "draft-memo" },
        decide: ({ state }) => Promise.resolve(state.decision === "pass" ? "pass" : "proceed"),
      }),
      draftMemoNaive,
      outreachNaive,
    ],
    outputs: {
      lead: LEAD_REF_SCHEMA,
      classification: z.object({ verdict: VerdictSchema, reason: z.string().min(1), by: z.literal("rules") }),
      inconsistency: z.object({ flagged: z.boolean(), detail: z.string().min(1) }),
      score: z.object({ total: z.number().min(0).max(SCORE_SCALE), facets: z.record(z.string(), z.number()) }).optional(),
      decision: DecisionSchema,
      memo: z.object({ title: z.string().min(1), decision: DecisionSchema, thesisFit: z.string().min(1), highlights: z.string().min(1), risks: z.string().min(1), nextStep: z.string().min(1), narrative: z.string().min(1) }).optional(),
      outreach: OutreachSchema.optional(),
    },
    quality: {
      graders: [{ name: "baseline-decision", tier: "goal" }],
      sampling: { rate: 0, min: 0, window: "24h" },
      scenarios: config.scenariosDir,
    },
    config: { schema: DealflowConfigSchema, value: config },
  });
}
