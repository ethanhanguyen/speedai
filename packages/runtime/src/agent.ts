// Agent facade (M1b): Vercel AI SDK ToolLoopAgent wrapped so every model call and
// tool call is audit-wired. USD cost comes from the versioned price table in config
// (invariant 3) — an unpriced model fails loudly instead of silently spending.
// The approval gate hook point is live here: consequential tools consult the gate
// (stubbed auto-approve until M2a fills it).
import { isStepCount, ToolLoopAgent, tool, wrapLanguageModel, type ToolSet } from "ai";
import type { LanguageModelV4 } from "@ai-sdk/provider";
import type { AuditEventInput } from "@speedai/audit";
import type { Logger, Settings } from "@speedai/config";
import { resolveRouting, type RoutingPolicyName } from "@speedai/routing";
import type { Sql } from "postgres";
import { emitEvent } from "./events.ts";
import { callTool, ToolGateRejectionError, type ApprovalGate, type ToolSpec } from "./tools.ts";
import type { RuntimeKnobs } from "./knobs.ts";

/** Tokens per million — the pricing unit boundary for USD/MTok conversion. */
const TOKENS_PER_MILLION = 1_000_000;

export interface AgentFacadeDeps {
  settings: Settings;
  sql: Sql;
  knobs: RuntimeKnobs;
  gate: ApprovalGate;
  log: Logger;
  bindings: { workspaceId: string; taskId: string; runId: string };
  /** Model instances by model id — routing resolves WHICH id; this supplies the instance. */
  models: Record<string, LanguageModelV4>;
  tools: readonly ToolSpec[];
  instructions?: string | undefined;
  /** Per-call routing intent (M3): omit for the workspace default policy. */
  policy?: RoutingPolicyName;
  /** Cascade escalation signal (0..1) — below the configured threshold escalates. */
  confidence?: number;
}

export interface AgentFacade {
  run(prompt: string): Promise<{ text: string }>;
}

/** Payload of one priced model call — the model.call event body. */
export interface ModelCallPayload {
  model: string;
  promptTokens: number;
  completionTokens: number;
  usdCost: number;
  policy: string;
}

/**
 * Wrap a language model so every call is priced and audit-emitted (invariant 3:
 * an unpriced model fails loudly instead of silently spending). Shared by the
 * agent facade AND the artifacts VLM extractor — one pricing implementation,
 * no copies (invariant 2). `emit` receives the model.call payload.
 */
export function createPricedModel(deps: {
  model: LanguageModelV4;
  priceTable: RuntimeKnobs["priceTable"];
  policy: string;
  log: Logger;
  emit: (payload: ModelCallPayload) => Promise<void>;
}): LanguageModelV4 {
  return wrapLanguageModel({
    model: deps.model,
    middleware: [
      {
        wrapGenerate: async ({ doGenerate, model: called }) => {
          const result = await doGenerate();
          const modelId = called.modelId;
          const price = deps.priceTable[modelId];
          if (!price) {
            throw new Error(
              `runtime.pricing.models has no entry for model "${modelId}" — add a priced version to config before running it (invariant 3: no unpriced model spend)`,
            );
          }
          const promptTokens = result.usage.inputTokens.total ?? 0;
          const completionTokens = result.usage.outputTokens.total ?? 0;
          const usdCost = (promptTokens * price.inputUsdPerMTok + completionTokens * price.outputUsdPerMTok) / TOKENS_PER_MILLION;
          await deps.emit({ model: modelId, promptTokens, completionTokens, usdCost, policy: deps.policy });
          deps.log.info({ modelId, promptTokens, completionTokens, usdCost }, "model call complete");
          return result;
        },
      },
    ],
  });
}

export function createAgentFacade(deps: AgentFacadeDeps): AgentFacade {
  // Routing (M3) decides WHICH model this facade uses and what the model.call
  // events report as the policy — the workspace default when the caller passes
  // none. A resolved model with no supplied instance fails loudly: substituting
  // a different model silently would misprice every call.
  const decision = resolveRouting(deps.knobs.routing, { policy: deps.policy, confidence: deps.confidence });
  const model = deps.models[decision.modelId];
  if (model === undefined) {
    throw new Error(
      `runtime: routing policy "${decision.policy}" resolved model "${decision.modelId}" but no model instance was provided — pass RuntimeOptions.models["${decision.modelId}"] (fail loud, never silently substitute)`,
    );
  }
  deps.log.info({ policy: decision.policy, modelId: decision.modelId, ...(deps.confidence !== undefined ? { confidence: deps.confidence } : {}) }, "agent facade bound to routing decision");
  const emit = (type: AuditEventInput["type"], payload: unknown) =>
    emitEvent(deps.sql, deps.knobs.audit.batchSize, deps.log, {
      type,
      payload: payload as never,
      workspaceId: deps.bindings.workspaceId,
      taskId: deps.bindings.taskId,
      runId: deps.bindings.runId,
    });

  const pricedModel = createPricedModel({
    model,
    priceTable: deps.knobs.priceTable,
    policy: decision.policy,
    log: deps.log,
    emit: async (payload) => {
      await emit("model.call", payload);
    },
  });

  const tools: ToolSet = {};
  for (const spec of deps.tools) {
    tools[spec.tool] = tool({
      description: spec.description,
      inputSchema: spec.inputSchema,
      execute: (args) => callTool({ sql: deps.sql, knobs: deps.knobs, log: deps.log, gate: deps.gate, bindings: deps.bindings }, spec, args),
    });
  }

  const agent = new ToolLoopAgent<never, ToolSet>({
    model: pricedModel,
    tools,
    stopWhen: isStepCount(deps.knobs.agent.maxSteps),
    // exactOptionalPropertyTypes: only set instructions when actually provided.
    ...(deps.instructions !== undefined ? { instructions: deps.instructions } : {}),
  });

  return {
    async run(prompt) {
      const result = await agent.generate({ prompt });
      // The AI SDK loop captures tool-execute throws as tool-error content parts so
      // the model can adapt. An approval-gate rejection is different: it must end
      // the run — surface it here instead of letting it pass silently (invariant 5).
      for (const step of result.steps) {
        for (const part of step.content) {
          if (part.type === "tool-error" && part.error instanceof ToolGateRejectionError) {
            throw part.error;
          }
        }
      }
      return { text: result.text };
    },
  };
}
