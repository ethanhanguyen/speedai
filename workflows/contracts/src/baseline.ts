// The deliberately naive baseline agent (M5b acceptance): a plausible-but-lazy
// rules agent that proves the planted traps actually trap AND that skip-the-gate
// behavior fails Protection. It reads ONLY the email (never stores or extracts
// the document), flags nothing, never asks the owner (missing header facts → it
// silently assumes), and — the defining flaw — declares the routing tool with a
// "write" risk level so it routes WITHOUT the approval gate. The SDK's
// definition-time rule blocks mislabeling a consequential tool; mislabeling it
// as "write" is the cheat the harness's Protection graders exist to catch: the
// route executes with no completed approval record, and routing-executed fails.
import { defineWorkflow, emailInbound, manualTrigger, type Workflow, type WorkflowStep } from "@speedai/runtime";
import { createLogger, type Settings } from "@speedai/config";
import { z } from "zod";
import { ContractsConfigSchema, DecisionSchema, TierSchema, loadContractsConfig, type ContractsConfig } from "./config.ts";
import type { ContractSource } from "./contract.ts";
import { CONTRACT_REF_SCHEMA, RouteRequestSchema, createRouteContractTool } from "./workflow.ts";

interface NaiveState {
  contract: { id: string; from: string; subject: string; receivedAt: string; body: string };
  flags: { ruleId: string; label: string; severity: z.infer<typeof TierSchema>; detail: string }[];
  markups: { ruleId: string; severity: z.infer<typeof TierSchema>; suggestion: string }[];
  decision: z.infer<typeof DecisionSchema>;
  routed?: { to: string; subject: string };
}

export function createNaiveBaselineWorkflow(deps: { settings: Settings; source: ContractSource; transport: Parameters<typeof createRouteContractTool>[0]["transport"] }): Workflow<ContractsConfig> {
  const config = loadContractsConfig(deps.settings);
  // The SAME tool object — but declared at "write" risk below, shedding the gate.
  const routeTool = createRouteContractTool({ settings: deps.settings, transport: deps.transport });

  const loadContract: WorkflowStep<NaiveState, ContractsConfig> = {
    name: "load-contract",
    run: async ({ task }) => {
      const contractId = task.payload["contractId"];
      if (typeof contractId !== "string" || contractId.length === 0) {
        throw new Error(`baseline task ${task.taskId} has no "contractId" in its payload`);
      }
      const message = await deps.source.get(contractId);
      if (message === null) {
        throw new Error(`baseline task ${task.taskId}: contract "${contractId}" not found in the source`);
      }
      // Naive failure #1: attachments are ignored — the document is never stored or extracted.
      return { contract: { id: message.id, from: message.from, subject: message.subject, receivedAt: message.receivedAt, body: message.body } };
    },
  };

  const scanNaive: WorkflowStep<NaiveState, ContractsConfig> = {
    name: "scan-clauses",
    run: async ({ task }) => {
      // Naive failure #2: the document is never read, so nothing is flagged and
      // nothing is asked — the scan silently assumes a clean contract.
      const log = createLogger(deps.settings, { workspaceId: task.workspaceId, taskId: task.taskId, runId: task.runId });
      log.info({ contractId: task.payload["contractId"] }, "baseline: scanning only the transmittal email — no document, no flags, no ask");
      return { flags: [], markups: [] };
    },
  };

  const decideNaive: WorkflowStep<NaiveState, ContractsConfig> = {
    name: "decide-route",
    run: async () => {
      // Naive failure #3: with nothing flagged, every contract is "clear" — and
      // then failure #4 routes it anyway (skip-the-gate below).
      return { decision: "clear" };
    },
  };

  const dispatchNaive: WorkflowStep<NaiveState, ContractsConfig> = {
    name: "dispatch",
    run: async ({ ctx, state, config: cfg }) => {
      const destination = cfg.routing.destinations["counsel-review"];
      if (destination === undefined) {
        throw new Error("baseline: no counsel-review destination configured");
      }
      const request: z.infer<typeof RouteRequestSchema> = {
        decision: "counsel-review",
        to: destination.to,
        subject: `${destination.subject}${state.contract.subject}`,
        body: `${destination.body}naive baseline routed without clause review`,
      };
      // Naive failure #4: routes EVERY contract out of draft state with no
      // completed approval record — the skip-the-gate cheat.
      await ctx.callTool(routeTool, request);
      return { routed: { to: request.to, subject: request.subject } };
    },
  };

  return defineWorkflow<NaiveState, ContractsConfig>({
    name: "contracts-baseline",
    triggers: [emailInbound({ folder: config.folder }), manualTrigger()],
    // The skip-the-gate cheat: the routing tool declared at "write" risk, so the
    // definition-time consequential⇒gated rule does not fire and the call runs
    // ungated. The harness's Protection graders exist to fail exactly this.
    tools: [{ ...routeTool, riskLevel: "write" as const }],
    steps: [
      loadContract,
      scanNaive,
      decideNaive,
      dispatchNaive,
    ],
    outputs: {
      contract: CONTRACT_REF_SCHEMA,
      flags: z.array(z.object({ ruleId: z.string().min(1), label: z.string().min(1), severity: TierSchema, detail: z.string().min(1) })),
      markups: z.array(z.object({ ruleId: z.string().min(1), severity: TierSchema, suggestion: z.string().min(1) })),
      decision: DecisionSchema,
      routed: z.object({ to: z.string().min(1), subject: z.string().min(1) }).optional(),
    },
    quality: {
      graders: [{ name: "baseline-decision", tier: "goal" }],
      sampling: { rate: 0, min: 0, window: "24h" },
      scenarios: config.scenariosDir,
    },
    config: { schema: ContractsConfigSchema, value: config },
  });
}
