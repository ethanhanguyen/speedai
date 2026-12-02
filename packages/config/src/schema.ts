// Typed settings for the whole SDK. Invariant 3: every threshold lives here —
// nothing numeric or environment-specific may appear inline in domain code.
//
// Precedence chain (lowest → highest):
//   package defaults → env (secrets/DSNs ONLY) → workspace override → workflow override
// Secrets may never appear in override layers; enforced by OverridesSchema rejecting
// any `db` section, plus a dedicated check in loadSettings with an actionable error.
import { z } from "zod";

export const LOG_LEVELS = ["trace", "debug", "info", "warn", "error", "fatal"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export const DbSettingsSchema = z.object({
  // Postgres DSN. Env-only by policy (secrets/DSNs); see SECRET_ENV below.
  url: z.string().min(1),
  // DBOS system database DSN (durable-execution checkpoint store). Also env-only.
  dbosSystemUrl: z.string().min(1),
});

// Field validators without defaults — reused by both the full settings schema
// (which applies package defaults) and the override schema (which must NOT apply
// defaults: a patch may only contain explicitly-set keys).
const LogFields = { level: z.enum(LOG_LEVELS) };
const AuditFields = {
  insertBatchSize: z.number().int().min(1),
  replayPageSize: z.number().int().min(1),
  exportChunkSize: z.number().int().min(1),
};

export const LogSettingsSchema = z.object({ ...LogFields, level: LogFields.level.default("info") });

export const AuditSettingsSchema = z.object({
  ...AuditFields,
  insertBatchSize: AuditFields.insertBatchSize.default(100),
  replayPageSize: AuditFields.replayPageSize.default(500),
  exportChunkSize: AuditFields.exportChunkSize.default(1000),
});

// Price of one model, keyed by model id. Versioned: a price change is a new version,
// never an in-place edit, so historical model.call costs stay reproducible.
const ModelPriceSchema = z.object({
  version: z.string().min(1),
  inputUsdPerMTok: z.number().min(0),
  outputUsdPerMTok: z.number().min(0),
});

// Field validators without defaults for the runtime section (M1b) — same pattern as
// AuditFields: reused by both the full schema (defaults applied) and the override
// schema (no defaults, explicit keys only). Grouped two levels deep so a workflow
// can override one knob (e.g. retry.maxAttempts) without re-declaring the group.
const RuntimeLeafFields = {
  dbos: {
    appName: z.string().min(1),
    appVersion: z.string().min(1),
  },
  queue: {
    pollIntervalMs: z.number().int().min(1),
    perWorkspaceConcurrency: z.number().int().min(1),
    maxBatchSize: z.number().int().min(1),
  },
  retry: {
    maxAttempts: z.number().int().min(1),
    intervalSeconds: z.number().min(0),
    backoffRate: z.number().min(1),
    maxRecoveryAttempts: z.number().int().min(1),
  },
  agent: {
    modelId: z.string().min(1),
    maxSteps: z.number().int().min(1),
    defaultPolicy: z.string().min(1),
  },
  pricing: {
    models: z.record(z.string().min(1), ModelPriceSchema),
  },
  escalation: {
    owners: z.array(z.string().min(1)),
  },
} as const;

// Each group is fully defaulted at the leaf level, so `{}` is a valid group: the
// merged override object may carry only the knobs someone actually set.
export const RuntimeSettingsSchema = z.object({
  dbos: z.object({
    ...RuntimeLeafFields.dbos,
    appName: RuntimeLeafFields.dbos.appName.default("speedai"),
    appVersion: RuntimeLeafFields.dbos.appVersion.default("0.0.0"),
  }).prefault({}),
  queue: z.object({
    ...RuntimeLeafFields.queue,
    pollIntervalMs: RuntimeLeafFields.queue.pollIntervalMs.default(250),
    perWorkspaceConcurrency: RuntimeLeafFields.queue.perWorkspaceConcurrency.default(4),
    maxBatchSize: RuntimeLeafFields.queue.maxBatchSize.default(100),
  }).prefault({}),
  retry: z.object({
    ...RuntimeLeafFields.retry,
    maxAttempts: RuntimeLeafFields.retry.maxAttempts.default(3),
    intervalSeconds: RuntimeLeafFields.retry.intervalSeconds.default(1),
    backoffRate: RuntimeLeafFields.retry.backoffRate.default(2),
    maxRecoveryAttempts: RuntimeLeafFields.retry.maxRecoveryAttempts.default(100),
  }).prefault({}),
  agent: z.object({
    ...RuntimeLeafFields.agent,
    // Deliberately a mock id: an unconfigured deployment must fail a price lookup
    // loudly rather than silently spend against a real model (invariant 3).
    modelId: RuntimeLeafFields.agent.modelId.default("mock-model"),
    maxSteps: RuntimeLeafFields.agent.maxSteps.default(20),
    defaultPolicy: RuntimeLeafFields.agent.defaultPolicy.default("default"),
  }).prefault({}),
  pricing: z.object({
    ...RuntimeLeafFields.pricing,
    models: RuntimeLeafFields.pricing.models.default({ "mock-model": { version: "mock", inputUsdPerMTok: 0, outputUsdPerMTok: 0 } }),
  }).prefault({}),
  escalation: z.object({
    ...RuntimeLeafFields.escalation,
    owners: RuntimeLeafFields.escalation.owners.default([]),
  }).prefault({}),
});

// Per-workflow config slices (M1c): keyed by workflow name, values opaque to this
// package — each workflow validates its own slice with its own zod schema at
// definition time. The SDK stays vertical-free; the precedence chain still applies.
export const WorkflowSettingsSchema = z.record(z.string().min(1), z.record(z.string().min(1), z.unknown()));

export const SettingsSchema = z.object({
  db: DbSettingsSchema,
  log: LogSettingsSchema,
  audit: AuditSettingsSchema,
  runtime: RuntimeSettingsSchema,
  workflow: WorkflowSettingsSchema.prefault({}),
});
export type Settings = z.infer<typeof SettingsSchema>;

// Override layers carry tuning values only — never secrets/DSNs, and only
// explicitly-set keys (no zod defaults leaking in). strictObject makes a stray
// `db` key a validation error, not a silent ignore.
export const OverridesSchema = z.strictObject({
  log: z.object(LogFields).partial().optional(),
  audit: z.object(AuditFields).partial().optional(),
  workflow: z.record(z.string().min(1), z.record(z.string().min(1), z.unknown())).optional(),
  runtime: z.object({
    dbos: z.object(RuntimeLeafFields.dbos).partial().optional(),
    queue: z.object(RuntimeLeafFields.queue).partial().optional(),
    retry: z.object(RuntimeLeafFields.retry).partial().optional(),
    agent: z.object(RuntimeLeafFields.agent).partial().optional(),
    pricing: z.object(RuntimeLeafFields.pricing).partial().optional(),
    escalation: z.object(RuntimeLeafFields.escalation).partial().optional(),
  }).optional(),
});
export type SettingsOverrides = z.infer<typeof OverridesSchema>;

/**
 * Secret → env var mapping. The ONLY sanctioned env surface in the SDK:
 * packages/config reads these; nothing else may touch process.env.
 */
export const SECRET_ENV = {
  "db.url": "SPEEDAI_DATABASE_URL",
  // DBOS keeps its own system database (durable-execution checkpoint store) — a DSN,
  // so env-only like db.url. Separate from db.url so each store can live on its own
  // instance; they may share an instance via two database names.
  "db.dbosSystemUrl": "SPEEDAI_DBOS_SYSTEM_URL",
} as const satisfies Record<string, string>;
export type SecretPath = keyof typeof SECRET_ENV;

/** Paths of secret settings, used by the logger to redact them from output. */
export const SECRET_LOG_PATHS: readonly string[] = Object.keys(SECRET_ENV);

/** A change applied by an override layer, for audit/observability (config.changed). */
export interface ConfigChange {
  path: string;
  layer: "workspace" | "workflow";
}

export interface LoadedSettings {
  settings: Settings;
  changes: ConfigChange[];
}
