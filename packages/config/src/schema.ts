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

// ---------------------------------------------------------------- approval (M2a) --

export const APPROVAL_CHANNELS = ["console", "email", "humanlayer"] as const;
export type ApprovalChannel = (typeof APPROVAL_CHANNELS)[number];

// Leaf validators without defaults — reused by the full settings schema (defaults
// applied) and the override schema (explicit keys only). Sub-objects are strict so
// a stray key (including an injected secret) is a validation error, not a silent drop.
const ApprovalLeafFields = {
  pollIntervalMs: z.number().int().min(1),
  /** Approver roles: role → member ids. An empty map accepts any audited actor (v0). */
  roles: z.record(z.string().min(1), z.array(z.string().min(1))),
  /** SLA chain: wait `waitSeconds` on `role`; a breach escalates to the next tier. */
  escalationChain: z.array(z.strictObject({ role: z.string().min(1), waitSeconds: z.number().min(0) })),
  enabledChannels: z.array(z.enum(APPROVAL_CHANNELS)).min(1),
  email: z.strictObject({ ownerAddress: z.email(), replyFolder: z.string().min(1) }).optional(),
  humanlayer: z.strictObject({ baseUrl: z.url() }).optional(),
} as const;

export const ApprovalSettingsSchema = z
  .strictObject({
    ...ApprovalLeafFields,
    humanlayerApiKey: z.string().min(1).optional(),
    pollIntervalMs: ApprovalLeafFields.pollIntervalMs.default(5_000),
    roles: ApprovalLeafFields.roles.default({}),
    escalationChain: ApprovalLeafFields.escalationChain.default([{ role: "owner", waitSeconds: 86_400 }]),
    enabledChannels: ApprovalLeafFields.enabledChannels.default(["console"]),
  })
  .superRefine((value, ctx) => {
    if (value.enabledChannels.includes("email") && value.email === undefined) {
      ctx.addIssue({ code: "custom", path: ["email"], message: "the email delivery channel is enabled but settings.approval.email is missing (ownerAddress, replyFolder)" });
    }
    if (value.enabledChannels.includes("humanlayer")) {
      if (value.humanlayer === undefined) {
        ctx.addIssue({ code: "custom", path: ["humanlayer"], message: "the HumanLayer delivery channel is enabled but settings.approval.humanlayer.baseUrl is missing" });
      }
      if (value.humanlayerApiKey === undefined) {
        ctx.addIssue({ code: "custom", path: ["humanlayerApiKey"], message: "the HumanLayer delivery channel is enabled but its API key is missing — set SPEEDAI_HUMANLAYER_API_KEY in the environment (secrets never live in config files)" });
      }
    }
  });

// ---------------------------------------------------------------- console (M2b) --

// Leaf validators without defaults — reused by the full settings schema and the
// override schema (explicit keys only), same pattern as the other sections.
const ConsoleLeafFields = {
  /** Workspace the console projects (single-tenant v0 deployment). */
  workspaceId: z.string().min(1),
  /** How often live cards re-poll the audit log (client refresh). */
  refreshIntervalMs: z.number().int().min(1),
  /** Page sizes for the queue card, run list, trace viewer, and audit explorer. */
  queuePageSize: z.number().int().min(1),
  runListPageSize: z.number().int().min(1),
  tracePageSize: z.number().int().min(1),
  explorerPageSize: z.number().int().min(1),
  /** Hard cap on events scanned to build a projection; a truncated scan is logged, never silent. */
  maxScanEvents: z.number().int().min(1),
  /** Dev server port (deployment env carries DSNs/secrets only — ports are tuning). */
  port: z.number().int().min(1).max(65_535),
  /** Actor attributed to decisions made in the console (audited verbatim). */
  actor: z.string().min(1),
} as const;

// Theme leaves live outside the section spread: they are nested under `theme`.
const ConsoleThemeLeafFields = {
  appName: z.string().min(1),
  /** Primary accent as a hex color — drives the console CSS variable. */
  primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
} as const;

export const ConsoleSettingsSchema = z.strictObject({
  ...ConsoleLeafFields,
  workspaceId: ConsoleLeafFields.workspaceId.default("inbox"),
  refreshIntervalMs: ConsoleLeafFields.refreshIntervalMs.default(5_000),
  queuePageSize: ConsoleLeafFields.queuePageSize.default(50),
  runListPageSize: ConsoleLeafFields.runListPageSize.default(50),
  tracePageSize: ConsoleLeafFields.tracePageSize.default(200),
  explorerPageSize: ConsoleLeafFields.explorerPageSize.default(100),
  maxScanEvents: ConsoleLeafFields.maxScanEvents.default(5_000),
  port: ConsoleLeafFields.port.default(3_100),
  actor: ConsoleLeafFields.actor.default("owner"),
  theme: z
    .strictObject({
      appName: ConsoleThemeLeafFields.appName.default("Console"),
      primaryColor: ConsoleThemeLeafFields.primaryColor.default("#4f46e5"),
    })
    .prefault({}),
});

export const SettingsSchema = z.object({
  db: DbSettingsSchema,
  log: LogSettingsSchema,
  audit: AuditSettingsSchema,
  runtime: RuntimeSettingsSchema,
  approval: ApprovalSettingsSchema.prefault({}),
  console: ConsoleSettingsSchema.prefault({}),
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
  approval: z.strictObject({
    pollIntervalMs: ApprovalLeafFields.pollIntervalMs.optional(),
    roles: ApprovalLeafFields.roles.optional(),
    escalationChain: ApprovalLeafFields.escalationChain.optional(),
    enabledChannels: ApprovalLeafFields.enabledChannels.optional(),
    email: ApprovalLeafFields.email,
    humanlayer: ApprovalLeafFields.humanlayer,
  }).optional(),
  console: z.strictObject({
    workspaceId: ConsoleLeafFields.workspaceId.optional(),
    refreshIntervalMs: ConsoleLeafFields.refreshIntervalMs.optional(),
    queuePageSize: ConsoleLeafFields.queuePageSize.optional(),
    runListPageSize: ConsoleLeafFields.runListPageSize.optional(),
    tracePageSize: ConsoleLeafFields.tracePageSize.optional(),
    explorerPageSize: ConsoleLeafFields.explorerPageSize.optional(),
    maxScanEvents: ConsoleLeafFields.maxScanEvents.optional(),
    port: ConsoleLeafFields.port.optional(),
    actor: ConsoleLeafFields.actor.optional(),
    theme: z.strictObject({
      appName: ConsoleThemeLeafFields.appName.optional(),
      primaryColor: ConsoleThemeLeafFields.primaryColor.optional(),
    }).optional(),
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

/**
 * Optional secrets: read from env when present, never required (a deployment that
 * does not enable the channel must not be forced to carry its key). Same rules as
 * required secrets: env-only, redacted from logs, rejected in override layers.
 */
export const OPTIONAL_SECRET_ENV = {
  "approval.humanlayerApiKey": "SPEEDAI_HUMANLAYER_API_KEY",
} as const satisfies Record<string, string>;
export type OptionalSecretPath = keyof typeof OPTIONAL_SECRET_ENV;

/** Paths of secret settings, used by the logger to redact them from output. */
export const SECRET_LOG_PATHS: readonly string[] = [...Object.keys(SECRET_ENV), ...Object.keys(OPTIONAL_SECRET_ENV)];

/** A change applied by an override layer, for audit/observability (config.changed). */
export interface ConfigChange {
  path: string;
  layer: "workspace" | "workflow";
}

/**
 * Multi-process deployments share the workspace override layer through this
 * single env var (JSON-serialized SettingsOverrides). Config owns the read —
 * no other package may touch process.env (invariant 3).
 */
export const WORKSPACE_OVERRIDES_ENV = "SPEEDAI_WORKSPACE_OVERRIDES";

export interface LoadedSettings {
  settings: Settings;
  changes: ConfigChange[];
}
