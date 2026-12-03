// Routing policies (M3): cost as a control, not a log line. A policy names the
// model a run uses; budgets cap what a workspace may spend. Every value comes
// from typed config (invariant 3) — this module never hardcodes a model id, a
// threshold, or a price, and every referenced model must exist in the versioned
// price table or the deployment fails loudly at startup.
import { type RoutingPolicyName, type Settings } from "@speedai/config";

export type { RoutingPolicyName };

/** The settings→knobs mapping (invariant 3), mirroring runtimeKnobs/auditKnobs. */
export interface RoutingKnobs {
  defaultPolicy: RoutingPolicyName;
  policies: Settings["routing"]["policies"];
  budgets: Settings["routing"]["budgets"];
  pollIntervalMs: number;
  maxScanEvents: number;
}

export function routingKnobs(settings: Settings): RoutingKnobs {
  return {
    defaultPolicy: settings.routing.defaultPolicy,
    policies: settings.routing.policies,
    budgets: settings.routing.budgets,
    pollIntervalMs: settings.routing.pollIntervalMs,
    maxScanEvents: settings.quality.maxScanEvents,
  };
}

export interface RoutingDecision {
  policy: RoutingPolicyName;
  modelId: string;
}

/**
 * Resolve the policy → model for a run.
 *
 * - default / cost-capped / quality-max select their configured model directly.
 * - cascade starts cheap and escalates to the strong model when the run carries
 *   a confidence below the configured threshold. No confidence → cheap (the
 *   cost-first bias is deliberate and documented); the caller logs it.
 *
 * An unknown policy name cannot pass through typed config, but a deployment
 * wiring policies by string still gets a loud failure here instead of a silent
 * fallback to the default policy.
 */
export function resolveRouting(knobs: RoutingKnobs, input: { policy?: RoutingPolicyName | undefined; confidence?: number | undefined }): RoutingDecision {
  const policy = input.policy ?? knobs.defaultPolicy;
  switch (policy) {
    case "default":
      return { policy, modelId: knobs.policies.default.modelId };
    case "cost-capped":
      return { policy, modelId: knobs.policies["cost-capped"].modelId };
    case "quality-max":
      return { policy, modelId: knobs.policies["quality-max"].modelId };
    case "cascade": {
      const cascade = knobs.policies.cascade;
      const escalate = input.confidence !== undefined && input.confidence < cascade.confidenceThreshold;
      return { policy, modelId: escalate ? cascade.strongModelId : cascade.cheapModelId };
    }
    default: {
      const exhaustive: never = policy;
      throw new Error(`routing: unknown policy ${(exhaustive as string)} — policies come from settings.routing (invariant 3)`);
    }
  }
}

/**
 * The budget for a workspace: its own entry, else the "*" fallback, else null
 * (unguarded — the monitor logs that loudly rather than assuming a cap).
 */
export function budgetFor(knobs: RoutingKnobs, workspaceId: string): { softUsd: number; hardUsd: number; windowDays: number } | null {
  const own = knobs.budgets[workspaceId];
  if (own !== undefined) {
    return own;
  }
  return knobs.budgets["*"] ?? null;
}

/**
 * Every model a routing policy may select must be priced in the versioned price
 * table BEFORE a run needs it — a policy pointing at an unpriced model is a
 * misconfiguration, and misconfigurations fail at startup, not mid-run.
 */
export function assertPricedModels(settings: Settings): void {
  const priced = new Set(Object.keys(settings.runtime.pricing.models));
  const referenced: { policy: string; modelId: string }[] = [
    { policy: "default", modelId: settings.routing.policies.default.modelId },
    { policy: "cost-capped", modelId: settings.routing.policies["cost-capped"].modelId },
    { policy: "quality-max", modelId: settings.routing.policies["quality-max"].modelId },
    { policy: "cascade.cheap", modelId: settings.routing.policies.cascade.cheapModelId },
    { policy: "cascade.strong", modelId: settings.routing.policies.cascade.strongModelId },
  ];
  const missing = referenced.filter((entry) => !priced.has(entry.modelId));
  if (missing.length > 0) {
    const detail = missing.map((entry) => `${entry.policy} → "${entry.modelId}"`).join("; ");
    throw new Error(`routing: policies reference models with no price in runtime.pricing.models — ${detail}. Add priced versions to config before running (invariant 3: no unpriced model spend).`);
  }
}
