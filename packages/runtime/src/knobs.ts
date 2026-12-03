// The single mapping from typed settings to runtime operation knobs (invariant 3),
// mirroring auditKnobs in packages/audit: callers never hand-roll thresholds —
// they pass settings through here.
import type { Settings } from "@speedai/config";
import { routingKnobs, type RoutingKnobs } from "@speedai/routing";

export interface RuntimeKnobs {
  dbos: { appName: string; appVersion: string };
  queue: { pollIntervalMs: number; perWorkspaceConcurrency: number; maxBatchSize: number };
  /** DBOS step-retry config, mapped 1:1 from settings.runtime.retry. */
  step: { retriesAllowed: true; maxAttempts: number; intervalSeconds: number; backoffRate: number };
  workflow: { maxRecoveryAttempts: number };
  agent: { modelId: string; maxSteps: number };
  /** model id → priced version (invariant 3: prices never inline). */
  priceTable: Settings["runtime"]["pricing"]["models"];
  escalation: { owners: string[] };
  /** Fan-out execution (M3.5): max parallel checkpointed steps per fan-out node. */
  fanOut: { maxConcurrency: number };
  audit: { batchSize: number };
  /** Routing policies + budgets (M3) — the facade resolves models through these. */
  routing: RoutingKnobs;
}

export function runtimeKnobs(settings: Settings): RuntimeKnobs {
  return {
    dbos: { appName: settings.runtime.dbos.appName, appVersion: settings.runtime.dbos.appVersion },
    queue: {
      pollIntervalMs: settings.runtime.queue.pollIntervalMs,
      perWorkspaceConcurrency: settings.runtime.queue.perWorkspaceConcurrency,
      maxBatchSize: settings.runtime.queue.maxBatchSize,
    },
    step: {
      retriesAllowed: true,
      maxAttempts: settings.runtime.retry.maxAttempts,
      intervalSeconds: settings.runtime.retry.intervalSeconds,
      backoffRate: settings.runtime.retry.backoffRate,
    },
    workflow: { maxRecoveryAttempts: settings.runtime.retry.maxRecoveryAttempts },
    agent: {
      modelId: settings.runtime.agent.modelId,
      maxSteps: settings.runtime.agent.maxSteps,
    },
    priceTable: settings.runtime.pricing.models,
    escalation: { owners: settings.runtime.escalation.owners },
    fanOut: { maxConcurrency: settings.runtime.fanOut.maxConcurrency },
    audit: { batchSize: settings.audit.insertBatchSize },
    routing: routingKnobs(settings),
  };
}
