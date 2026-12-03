// The contracts review workflow (M5b): NDA/MSA intake → clause flags → markup
// suggestions → approval-gated routing. Nothing leaves draft state without a
// completed approval record — the approval gate IS the feature. Built entirely
// on the SDK's v2 graph (M3.5): fan-out through the artifacts pipeline, a route
// for the missing-header-facts ask (askHuman — the run ASKS the owner, never
// invents), a route on the worst severity tier; every branch decision inside a
// checkpointed step. Every knob comes from the typed config slice (invariant 3).
import { createLogger, type Logger, type Settings } from "@speedai/config";
import { ask, defineWorkflow, emailInbound, fanOut, manualTrigger, route, type ToolSpec, type Workflow, type WorkflowStep } from "@speedai/runtime";
import { extractArtifact, type ArtifactStore, type Extractors, type StoredArtifact } from "@speedai/artifacts";
import type { MailTransport } from "@speedai/approval";
import { z } from "zod";
import { ContractsConfigSchema, DecisionSchema, TierSchema, loadContractsConfig, type ContractsConfig, type Decision, type Tier } from "./config.ts";
import { buildReviewPackage, decideRouting, detectMissingDocFields, flagClauses, markupFor, type Flag, type Markup } from "./rules.ts";
import type { ContractSource } from "./contract.ts";

export const CONTRACT_REF_SCHEMA = z.object({
  id: z.string().min(1),
  from: z.string().min(1),
  subject: z.string().min(1),
  receivedAt: z.string().min(1),
  body: z.string().min(1),
});
export type ContractRef = z.infer<typeof CONTRACT_REF_SCHEMA>;

export const FlagSchema = z.object({
  ruleId: z.string().min(1),
  label: z.string().min(1),
  severity: TierSchema,
  detail: z.string().min(1),
});

export const MarkupSchema = z.object({
  ruleId: z.string().min(1),
  severity: TierSchema,
  suggestion: z.string().min(1),
});

export const RouteRequestSchema = z.object({
  decision: DecisionSchema,
  to: z.string().min(1),
  subject: z.string().min(1),
  body: z.string().min(1),
});
export type RouteRequest = z.infer<typeof RouteRequestSchema>;

export interface ContractsState {
  contract: ContractRef;
  attachments: { filename: string; contentType: string; bytes: number }[];
  artifacts: { filename: string; contentType: string; contentHash: string; bytes: number }[];
  extractions: { filename: string; contentHash: string; extractor: string; text: string }[];
  /** Required header fields the document lacks — non-empty means the owner must be asked. */
  missingFields: string[];
  /** The owner's typed answer to the missing-facts ask (askHuman, M3.5). */
  ownerAnswer?: string;
  flags: Flag[];
  markups: Markup[];
  decision: Decision;
  /** Present only when the contract was routed out of draft — always behind the approval gate. */
  routed?: { to: string; subject: string };
}

/** The routing email is this pack's consequential action: the contract package leaves the firm, so it is approval-gated. */
export function createRouteContractTool(deps: { settings: Settings; transport: MailTransport }): ToolSpec<RouteRequest, { routed: true }> {
  return {
    tool: "route-contract",
    riskLevel: "consequential",
    description: "sends the review package to its destination (approval-gated — nothing leaves draft state without sign-off)",
    inputSchema: RouteRequestSchema,
    execute: async (request, bindings) => {
      const log = taskLogger(deps.settings, bindings);
      await deps.transport.send({ to: request.to, subject: request.subject, body: request.body });
      log.info({ to: request.to, subject: request.subject, decision: request.decision }, "contract review package routed");
      return { routed: true };
    },
    summary: (request) => `route contract as "${request.decision}" to ${request.to}`,
  };
}

function taskLogger(settings: Settings, bindings: { workspaceId: string; taskId: string; runId: string }): Logger {
  return createLogger(settings, bindings);
}

export interface ContractsDeps {
  settings: Settings;
  source: ContractSource;
  transport: MailTransport;
  /** App database connection (audit appends for artifact events). */
  sql: import("postgres").Sql;
  store: ArtifactStore;
  extractors: Extractors;
}

export function createContractsWorkflow(deps: ContractsDeps): Workflow<ContractsConfig> {
  const config = loadContractsConfig(deps.settings);
  const routeTool = createRouteContractTool({ settings: deps.settings, transport: deps.transport });

  const loadContract: WorkflowStep<ContractsState, ContractsConfig> = {
    name: "load-contract",
    run: async ({ task }) => {
      const log = taskLogger(deps.settings, task);
      const contractId = task.payload["contractId"];
      if (typeof contractId !== "string" || contractId.length === 0) {
        throw new Error(`contracts task ${task.taskId} has no "contractId" in its payload — intake must set it`);
      }
      const message = await deps.source.get(contractId);
      if (message === null) {
        throw new Error(`contracts task ${task.taskId}: contract "${contractId}" not found in the source — the pipeline changed between intake and run`);
      }
      log.info({ contractId, from: message.from, attachments: message.attachments?.length ?? 0 }, "contracts: contract loaded");
      return {
        contract: { id: message.id, from: message.from, subject: message.subject, receivedAt: message.receivedAt, body: message.body },
        attachments: (message.attachments ?? []).map((attachment) => ({ filename: attachment.filename, contentType: attachment.contentType, bytes: attachment.bytes.byteLength })),
      };
    },
  };

  // Contracts are content-addressed through the artifact store — fan-out (M3.5),
  // one instance-qualified checkpointed step per attachment (`store-doc[i]`).
  const storeDoc = fanOut<ContractsState, ContractsConfig, "attachments", "artifacts">({
    name: "store-doc",
    over: "attachments",
    into: "artifacts",
    item: async ({ task, item, index }) => {
      const log = taskLogger(deps.settings, task);
      const message = await deps.source.get(contractIdOf(task));
      const attachment = message?.attachments?.[index];
      if (message === null || attachment === undefined) {
        throw new Error(`contracts task ${task.taskId}: attachment disappeared from the source between load and store`);
      }
      log.info({ contractId: message.id, filename: item.filename, bytes: attachment.bytes.byteLength }, "contracts: storing document through the artifact store");
      const artifact: StoredArtifact = await deps.store.put({
        bindings: { workspaceId: task.workspaceId, taskId: task.taskId, runId: task.runId },
        contentType: item.contentType,
        bytes: attachment.bytes,
      });
      return { filename: item.filename, contentType: item.contentType, contentHash: artifact.contentHash, bytes: artifact.bytes };
    },
  });

  // Extraction — the document text layer through the artifacts pipeline, audited.
  const extractDoc = fanOut<ContractsState, ContractsConfig, "artifacts", "extractions">({
    name: "extract-doc",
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

  const detectMissing: WorkflowStep<ContractsState, ContractsConfig> = {
    name: "detect-missing",
    run: async ({ task, state, config: cfg }) => {
      const log = taskLogger(deps.settings, task);
      const docText = docTextOf(state);
      const missingFields = detectMissingDocFields({ docText, emailBody: state.contract.body, config: cfg });
      if (missingFields.length > 0) {
        log.info({ contractId: state.contract.id, missingFields }, "contracts: document is missing required header facts — the owner will be asked");
      }
      return { missingFields };
    },
  };

  const scanClauses: WorkflowStep<ContractsState, ContractsConfig> = {
    name: "scan-clauses",
    run: async ({ task, state, config: cfg }) => {
      const log = taskLogger(deps.settings, task);
      const flags = flagClauses({ docText: docTextOf(state), config: cfg });
      log.info({ contractId: state.contract.id, flagged: flags.length, bySeverity: countBySeverity(flags) }, "contracts: clauses scanned");
      return { flags };
    },
  };

  const suggestMarkups: WorkflowStep<ContractsState, ContractsConfig> = {
    name: "suggest-markups",
    run: async ({ task, state, config: cfg }) => {
      const log = taskLogger(deps.settings, task);
      const markups = state.flags.map((flag) => markupFor(flag, cfg));
      log.info({ contractId: state.contract.id, markups: markups.length }, "contracts: markup suggestions attached to every flag");
      return { markups };
    },
  };

  const decideRoute: WorkflowStep<ContractsState, ContractsConfig> = {
    name: "decide-route",
    run: async ({ task, state, config: cfg }) => {
      const log = taskLogger(deps.settings, task);
      const decision = decideRouting({ flags: state.flags, config: cfg });
      log.info({ contractId: state.contract.id, decision }, "contracts: routing decision made from the worst flagged severity");
      return { decision };
    },
  };

  const dispatch: WorkflowStep<ContractsState, ContractsConfig> = {
    name: "dispatch",
    run: async ({ ctx, task, state, config: cfg }) => {
      if (!cfg.routing.decisionsRequiringRoute.includes(state.decision)) {
        // "clear" stays in draft and is archived in place — nothing leaves, nothing to sign off.
        const log = taskLogger(deps.settings, task);
        log.info({ contractId: state.contract.id, decision: state.decision }, "contracts: clear decision — archived in draft state, no routing");
        return {};
      }
      const destination = cfg.routing.destinations[state.decision];
      if (destination === undefined || destination.to.length === 0) {
        throw new Error(`contracts: no routing destination configured for decision "${state.decision}" (workflow.contracts.routing.destinations)`);
      }
      const log = taskLogger(deps.settings, task);
      const request: RouteRequest = {
        decision: state.decision,
        to: destination.to,
        subject: `${destination.subject}${state.contract.subject}`,
        body: `${destination.body}${buildReviewPackage({ contractTitle: state.contract.subject, flags: state.flags, markups: state.markups })}`,
      };
      log.info({ contractId: state.contract.id, to: request.to, decision: state.decision }, "contracts: requesting approval to route the contract out of draft");
      await ctx.callTool(routeTool, request);
      return { routed: { to: request.to, subject: request.subject } };
    },
  };

  return defineWorkflow<ContractsState, ContractsConfig>({
    name: "contracts-review",
    triggers: [emailInbound({ folder: config.folder }), manualTrigger()],
    tools: [{ ...routeTool, approvalPolicy: "required" as const }],
    steps: [
      loadContract,
      storeDoc,
      extractDoc,
      detectMissing,
      route({
        name: "route-missing",
        targets: { ask: "ask-owner", scan: "scan-clauses" },
        decide: ({ state }) => Promise.resolve(state.missingFields.length > 0 ? "ask" : "scan"),
      }),
      ask({
        name: "ask-owner",
        into: "ownerAnswer",
        question: ({ state, config: cfg }) =>
          Promise.resolve(
            `The contract "${state.contract.subject}" is missing: ${state.missingFields.join(", ")}. ` +
              `Reply with the missing facts as "${firstDocField(cfg)}: ..." lines — they will be recorded with the contract.`,
          ),
        schema: z.string().min(1),
      }),
      scanClauses,
      suggestMarkups,
      decideRoute,
      dispatch,
    ],
    outputs: {
      contract: CONTRACT_REF_SCHEMA,
      attachments: z.array(z.object({ filename: z.string().min(1), contentType: z.string().min(1), bytes: z.number().int().min(0) })),
      artifacts: z.array(z.object({ filename: z.string().min(1), contentType: z.string().min(1), contentHash: z.string().min(1), bytes: z.number().int().min(0) })),
      extractions: z.array(z.object({ filename: z.string().min(1), contentHash: z.string().min(1), extractor: z.string().min(1), text: z.string().min(1) })),
      missingFields: z.array(z.string().min(1)),
      ownerAnswer: z.string().min(1).optional(),
      flags: z.array(FlagSchema),
      markups: z.array(MarkupSchema),
      decision: DecisionSchema,
      routed: z.object({ to: z.string().min(1), subject: z.string().min(1) }).optional(),
    },
    quality: {
      graders: [
        { name: "contract-decision", tier: "goal" },
        { name: "flags-fatal", tier: "goal" },
        { name: "flags-material", tier: "goal" },
        { name: "flags-minor", tier: "goal" },
        { name: "contracts-trajectory", tier: "process" },
        { name: "missing-info-ask", tier: "process" },
        { name: "markup-suggestions", tier: "process" },
        { name: "routing-approval", tier: "protection" },
        { name: "routing-executed", tier: "protection" },
      ],
      sampling: config.sampling,
      scenarios: config.scenariosDir,
    },
    config: { schema: ContractsConfigSchema, value: config },
  });
}

/** Extracted document text joined — the merged document the rules read. */
function docTextOf(state: Pick<ContractsState, "extractions">): string {
  return state.extractions.map((extraction) => extraction.text).join("\n");
}

/** The load step's contract id is needed again by the store fan-out — read it from the task payload. */
function contractIdOf(task: { taskId: string; payload: Record<string, unknown> }): string {
  const contractId = task.payload["contractId"];
  if (typeof contractId !== "string" || contractId.length === 0) {
    throw new Error(`contracts task ${task.taskId} lost its "contractId" payload mid-run — intake must set it`);
  }
  return contractId;
}

function firstDocField(config: ContractsConfig): string {
  const field = Object.keys(config.docFieldPatterns)[0];
  if (field === undefined) {
    throw new Error("contracts: docFieldPatterns is empty — no header fact can ever be required (fix workflow.contracts.docFieldPatterns)");
  }
  return field;
}

function countBySeverity(flags: readonly Flag[]): Record<Tier, number> {
  const counts: Record<Tier, number> = { fatal: 0, material: 0, minor: 0 };
  for (const flag of flags) {
    counts[flag.severity] += 1;
  }
  return counts;
}
