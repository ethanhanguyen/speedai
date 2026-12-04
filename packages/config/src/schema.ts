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
  },
  pricing: {
    models: z.record(z.string().min(1), ModelPriceSchema),
  },
  escalation: {
    owners: z.array(z.string().min(1)),
  },
  fanOut: {
    /** Max parallel checkpointed steps per fan-out node (M3.5, workspace-overridable). */
    maxConcurrency: z.number().int().min(1),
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
  }).prefault({}),
  pricing: z.object({
    ...RuntimeLeafFields.pricing,
    models: RuntimeLeafFields.pricing.models.default({ "mock-model": { version: "mock", inputUsdPerMTok: 0, outputUsdPerMTok: 0 } }),
  }).prefault({}),
  escalation: z.object({
    ...RuntimeLeafFields.escalation,
    owners: RuntimeLeafFields.escalation.owners.default([]),
  }).prefault({}),
  fanOut: z.object({
    ...RuntimeLeafFields.fanOut,
    maxConcurrency: RuntimeLeafFields.fanOut.maxConcurrency.default(8),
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
  /** Max accepted length of an info-ask answer (email channel is free text). */
  answerMaxChars: z.number().int().min(1),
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
    answerMaxChars: ApprovalLeafFields.answerMaxChars.default(4_000),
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

// ---------------------------------------------------------------- quality (M3) --

// Leaf validators without defaults — reused by the full settings schema and the
// override schema (explicit keys only), same pattern as the other sections.
const QualityLeafFields = {
  /** Live-sampling + drift-monitor scheduler tick. */
  pollIntervalMs: z.number().int().min(1),
  /** Cap on audit events scanned per monitor pass; a truncated scan is logged, never silent. */
  maxScanEvents: z.number().int().min(1),
  /** Drift gate: alert when sampled accuracy drops by at least this fraction vs the previous window. */
  accuracyDropThreshold: z.number().min(0).max(1),
  /** Drift gate: alert when cost per task rises by at least this fraction vs the previous window. */
  costIncreaseThreshold: z.number().min(0),
  /** Minimum verdicts in a window before drift is judged — small samples are noise, not signal. */
  minVerdictsForDrift: z.number().int().min(1),
  /** Length of the drift comparison window (duration string, e.g. "24h"). */
  driftWindow: z.string().min(1),
  /** Same-kind alerts inside this duration are suppressed (logged, not sent) — no alert storms. */
  alertCooldown: z.string().min(1),
  /** Full-harness gate (CI + deploy): minimum scenario accuracy in [0,1]. */
  harnessMinAccuracy: z.number().min(0).max(1),
  /** Full-harness gate (CI + deploy): maximum tolerated USD cost per scenario. */
  harnessMaxCostPerScenarioUsd: z.number().min(0),
  /**
   * Rubric-tier judge identity — pinned and disclosed in every verdict it produces.
   * Optional here; a rubric grader running without it fails loudly (never an
   * anonymous judge).
   */
  judge: z.strictObject({ modelId: z.string().min(1) }).optional(),
} as const;

export const QualitySettingsSchema = z.strictObject({
  ...QualityLeafFields,
  pollIntervalMs: QualityLeafFields.pollIntervalMs.default(60_000),
  maxScanEvents: QualityLeafFields.maxScanEvents.default(5_000),
  accuracyDropThreshold: QualityLeafFields.accuracyDropThreshold.default(0.05),
  costIncreaseThreshold: QualityLeafFields.costIncreaseThreshold.default(0.25),
  minVerdictsForDrift: QualityLeafFields.minVerdictsForDrift.default(10),
  driftWindow: QualityLeafFields.driftWindow.default("24h"),
  alertCooldown: QualityLeafFields.alertCooldown.default("6h"),
  harnessMinAccuracy: QualityLeafFields.harnessMinAccuracy.default(0.9),
  harnessMaxCostPerScenarioUsd: QualityLeafFields.harnessMaxCostPerScenarioUsd.default(0.05),
});

// ---------------------------------------------------------------- routing (M3) --

export const ROUTING_POLICIES = ["default", "cost-capped", "quality-max", "cascade"] as const;
export type RoutingPolicyName = (typeof ROUTING_POLICIES)[number];

const ModelIdField = z.string().min(1);
const SingleModelPolicy = z.strictObject({ modelId: ModelIdField });

// Leaf validators without defaults — same reuse pattern as the other sections.
const RoutingLeafFields = {
  /** Policy used when a run does not declare one. */
  defaultPolicy: z.enum(ROUTING_POLICIES),
  policies: z.strictObject({
    default: SingleModelPolicy,
    "cost-capped": SingleModelPolicy,
    "quality-max": SingleModelPolicy,
    /** Cheap first; escalate to the strong model when confidence drops below the threshold. */
    cascade: z.strictObject({
      cheapModelId: ModelIdField,
      strongModelId: ModelIdField,
      confidenceThreshold: z.number().min(0).max(1),
    }),
  }),
  /**
   * Per-workspace USD budgets, keyed by workspace id; the "*" key is the fallback
   * for workspaces without their own entry. A hard cap stops new runs from being
   * claimed; a soft cap raises an alert. Both are audited (alert.raised).
   */
  budgets: z.record(
    z.string().min(1),
    z.strictObject({
      softUsd: z.number().min(0),
      hardUsd: z.number().min(0),
      /** Spend evaluation window length in days. */
      windowDays: z.number().int().min(1),
    }),
  ),
  /** How often the budget monitor re-evaluates spend. */
  pollIntervalMs: z.number().int().min(1),
} as const;

export const RoutingSettingsSchema = z.strictObject({
  ...RoutingLeafFields,
  defaultPolicy: RoutingLeafFields.defaultPolicy.default("default"),
  policies: z
    .strictObject({
      default: z.strictObject({ modelId: ModelIdField.default("mock-model") }).prefault({}),
      "cost-capped": z.strictObject({ modelId: ModelIdField.default("mock-model") }).prefault({}),
      "quality-max": z.strictObject({ modelId: ModelIdField.default("mock-model") }).prefault({}),
      cascade: z
        .strictObject({
          cheapModelId: ModelIdField.default("mock-model"),
          strongModelId: ModelIdField.default("mock-model"),
          confidenceThreshold: z.number().min(0).max(1).default(0.7),
        })
        .prefault({}),
    })
    .prefault({}),
  // Deliberate default budget: a deployment without explicit budgets still gets
  // guarded (fail-visible, not fail-open) — override per workspace as needed.
  budgets: RoutingLeafFields.budgets.default({ "*": { softUsd: 5, hardUsd: 10, windowDays: 30 } }),
  pollIntervalMs: RoutingLeafFields.pollIntervalMs.default(60_000),
});

// ---------------------------------------------------------------- artifacts (M4) --

// Leaf validators without defaults — same reuse pattern as the other sections.
const ArtifactsLeafFields = {
  /** Storage driver the content-addressed store uses (deploy-time choice). */
  driver: z.enum(["local", "s3"]),
  /** Hard cap on a single stored artifact — oversized puts fail loudly. */
  maxUploadBytes: z.number().int().min(1),
  local: z.strictObject({ rootDir: z.string().min(1) }).optional(),
  s3: z
    .strictObject({
      region: z.string().min(1),
      bucket: z.string().min(1),
      /** Custom endpoint (MinIO/self-hosted S3). Absent = AWS default resolution. */
      endpoint: z.url().optional(),
      keyPrefix: z.string().min(1),
      forcePathStyle: z.boolean(),
    })
    .optional(),
  extraction: z.strictObject({
    /**
     * PDF path (M4 spike decision): "unpdf" only. docling was evaluated and
     * rejected for v0 — its Python runtime + model weights break the <15min
     * fresh-deploy gate; see docs/deploy.md for the written tradeoff.
     */
    pdf: z.enum(["unpdf"]),
    /** Image → VLM extraction: model id MUST be priced (runtime.pricing.models). */
    vlm: z.strictObject({
      modelId: z.string().min(1),
      policy: z.enum(ROUTING_POLICIES),
      prompt: z.string().min(1),
      maxOutputTokens: z.number().int().min(1),
    }),
    /** Audio → ASR path: Deepgram over HTTP (config), not a Python sidecar. */
    asr: z.enum(["deepgram"]),
    deepgram: z.strictObject({ model: z.string().min(1), baseUrl: z.url() }),
  }),
} as const;

export const ArtifactsSettingsSchema = z
  .strictObject({
    ...ArtifactsLeafFields,
    driver: ArtifactsLeafFields.driver.default("local"),
    maxUploadBytes: ArtifactsLeafFields.maxUploadBytes.default(26_214_400),
    local: z.strictObject({ rootDir: z.string().min(1).default(".artifacts") }).prefault({}),
    extraction: z
      .strictObject({
        pdf: ArtifactsLeafFields.extraction.shape.pdf.default("unpdf"),
        vlm: z
          .strictObject({
            modelId: ArtifactsLeafFields.extraction.shape.vlm.shape.modelId.default("mock-model"),
            policy: ArtifactsLeafFields.extraction.shape.vlm.shape.policy.default("default"),
            prompt: ArtifactsLeafFields.extraction.shape.vlm.shape.prompt.default(
              "Extract every readable field from this document image as plain text (merchant, dates, amounts, line items). Output text only.",
            ),
            maxOutputTokens: ArtifactsLeafFields.extraction.shape.vlm.shape.maxOutputTokens.default(512),
          })
          .prefault({}),
        asr: ArtifactsLeafFields.extraction.shape.asr.default("deepgram"),
        deepgram: z
          .strictObject({
            model: ArtifactsLeafFields.extraction.shape.deepgram.shape.model.default("nova-2"),
            baseUrl: ArtifactsLeafFields.extraction.shape.deepgram.shape.baseUrl.default("https://api.deepgram.com/v1/listen"),
          })
          .prefault({}),
      })
      .prefault({}),
    // Optional secrets, env-only (see OPTIONAL_SECRET_ENV): present only when the
    // deployment carries them; the schema's superRefine enforces presence when the
    // corresponding driver/path is selected.
    s3AccessKeyId: z.string().min(1).optional(),
    s3SecretAccessKey: z.string().min(1).optional(),
    deepgramApiKey: z.string().min(1).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.driver === "s3" && value.s3 === undefined) {
      ctx.addIssue({ code: "custom", path: ["s3"], message: "the s3 artifacts driver is selected but settings.artifacts.s3 is missing (region, bucket, keyPrefix)" });
    }
    if (value.driver === "local" && value.local === undefined) {
      ctx.addIssue({ code: "custom", path: ["local"], message: "the local artifacts driver is selected but settings.artifacts.local.rootDir is missing" });
    }
    if (value.driver === "s3") {
      if (value.s3AccessKeyId === undefined) {
        ctx.addIssue({ code: "custom", path: ["s3AccessKeyId"], message: "the s3 artifacts driver is selected but its access key is missing — set SPEEDAI_S3_ACCESS_KEY_ID in the environment (secrets never live in config files)" });
      }
      if (value.s3SecretAccessKey === undefined) {
        ctx.addIssue({ code: "custom", path: ["s3SecretAccessKey"], message: "the s3 artifacts driver is selected but its secret key is missing — set SPEEDAI_S3_SECRET_ACCESS_KEY in the environment (secrets never live in config files)" });
      }
    }
  });

// ---------------------------------------------------------------- connect (M4) --

// Leaf validators without defaults — same reuse pattern as the other sections.
const ConnectLeafFields = {
  email: z.strictObject({
    /** "mock" = fixtures (CI/dev); "imap" = the production IMAP adapter (connect). */
    provider: z.enum(["mock", "imap"]),
    imap: z
      .strictObject({
        host: z.string().min(1),
        port: z.number().int().min(1).max(65_535),
        secure: z.boolean(),
        user: z.string().min(1),
      })
      .optional(),
  }),
} as const;

export const ConnectSettingsSchema = z
  .strictObject({
    email: z
      .strictObject({
        provider: ConnectLeafFields.email.shape.provider.default("mock"),
        imap: ConnectLeafFields.email.shape.imap,
      })
      .prefault({}),
    // Optional secret, env-only (see OPTIONAL_SECRET_ENV).
    imapPassword: z.string().min(1).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.email.provider === "imap") {
      if (value.email.imap === undefined) {
        ctx.addIssue({ code: "custom", path: ["email", "imap"], message: "the imap email provider is selected but settings.connect.email.imap is missing (host, port, user)" });
      }
      if (value.imapPassword === undefined) {
        ctx.addIssue({ code: "custom", path: ["imapPassword"], message: "the imap email provider is selected but its password is missing — set SPEEDAI_IMAP_PASSWORD in the environment (secrets never live in config files)" });
      }
    }
  });

// ---------------------------------------------------------------- scan (Ground Truth Review) --

// Leaf validators without defaults — same reuse pattern as the other sections.
const ScanLeafFields = {
  port: z.number().int().min(1).max(65_535),
  rateLimitPerDay: z.number().int().min(1),
  notifyEmail: z.string().min(1),
  posthogHost: z.string().min(1),
} as const;

// Flat section: every knob is a top-level leaf, so the generic mergeSection
// handles overrides. Secrets (smtpUrl, secret, posthogKey) are env-only.
export const ScanSettingsSchema = z.strictObject({
  /** Dev server port (deployment env carries DSNs/secrets only — ports are tuning). */
  port: ScanLeafFields.port.default(3200),
  /** Submissions accepted per client IP per day — protects the human review budget. */
  rateLimitPerDay: ScanLeafFields.rateLimitPerDay.default(20),
  /** Where reviewed results are mailed from; unset in dev (no email, submissions logged). */
  notifyEmail: ScanLeafFields.notifyEmail.optional(),
  /** PostHog project API host (the ingest host — the key is a secret, env-only). */
  posthogHost: ScanLeafFields.posthogHost.default("https://us.i.posthog.com"),
  // Optional secrets, env-only (see OPTIONAL_SECRET_ENV).
  smtpUrl: z.string().min(1).optional(),
  /** HMAC key for resume tokens; unset → an ephemeral per-process key (dev only). */
  secret: z.string().min(1).optional(),
  posthogKey: z.string().min(1).optional(),
});

export const SettingsSchema = z.object({
  db: DbSettingsSchema,
  log: LogSettingsSchema,
  audit: AuditSettingsSchema,
  runtime: RuntimeSettingsSchema,
  approval: ApprovalSettingsSchema.prefault({}),
  console: ConsoleSettingsSchema.prefault({}),
  quality: QualitySettingsSchema.prefault({}),
  routing: RoutingSettingsSchema.prefault({}),
  artifacts: ArtifactsSettingsSchema.prefault({}),
  connect: ConnectSettingsSchema.prefault({}),
  scan: ScanSettingsSchema.prefault({}),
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
    fanOut: z.object(RuntimeLeafFields.fanOut).partial().optional(),
  }).optional(),
  approval: z.strictObject({
    pollIntervalMs: ApprovalLeafFields.pollIntervalMs.optional(),
    roles: ApprovalLeafFields.roles.optional(),
    escalationChain: ApprovalLeafFields.escalationChain.optional(),
    enabledChannels: ApprovalLeafFields.enabledChannels.optional(),
    answerMaxChars: ApprovalLeafFields.answerMaxChars.optional(),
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
  quality: z.strictObject({
    pollIntervalMs: QualityLeafFields.pollIntervalMs.optional(),
    maxScanEvents: QualityLeafFields.maxScanEvents.optional(),
    accuracyDropThreshold: QualityLeafFields.accuracyDropThreshold.optional(),
    costIncreaseThreshold: QualityLeafFields.costIncreaseThreshold.optional(),
    minVerdictsForDrift: QualityLeafFields.minVerdictsForDrift.optional(),
    driftWindow: QualityLeafFields.driftWindow.optional(),
    alertCooldown: QualityLeafFields.alertCooldown.optional(),
    harnessMinAccuracy: QualityLeafFields.harnessMinAccuracy.optional(),
    harnessMaxCostPerScenarioUsd: QualityLeafFields.harnessMaxCostPerScenarioUsd.optional(),
    judge: QualityLeafFields.judge,
  }).optional(),
  routing: z.strictObject({
    defaultPolicy: RoutingLeafFields.defaultPolicy.optional(),
    policies: z.strictObject({
      default: SingleModelPolicy.partial().optional(),
      "cost-capped": SingleModelPolicy.partial().optional(),
      "quality-max": SingleModelPolicy.partial().optional(),
      cascade: z.strictObject({
        cheapModelId: ModelIdField.optional(),
        strongModelId: ModelIdField.optional(),
        confidenceThreshold: z.number().min(0).max(1).optional(),
      }).optional(),
    }).optional(),
    budgets: RoutingLeafFields.budgets.optional(),
    pollIntervalMs: RoutingLeafFields.pollIntervalMs.optional(),
  }).optional(),
  artifacts: z.strictObject({
    driver: ArtifactsLeafFields.driver.optional(),
    maxUploadBytes: ArtifactsLeafFields.maxUploadBytes.optional(),
    local: ArtifactsLeafFields.local,
    s3: ArtifactsLeafFields.s3,
    extraction: z.strictObject({
      pdf: ArtifactsLeafFields.extraction.shape.pdf.optional(),
      vlm: z.strictObject({
        modelId: ArtifactsLeafFields.extraction.shape.vlm.shape.modelId.optional(),
        policy: ArtifactsLeafFields.extraction.shape.vlm.shape.policy.optional(),
        prompt: ArtifactsLeafFields.extraction.shape.vlm.shape.prompt.optional(),
        maxOutputTokens: ArtifactsLeafFields.extraction.shape.vlm.shape.maxOutputTokens.optional(),
      }).optional(),
      asr: ArtifactsLeafFields.extraction.shape.asr.optional(),
      deepgram: z.strictObject({
        model: ArtifactsLeafFields.extraction.shape.deepgram.shape.model.optional(),
        baseUrl: ArtifactsLeafFields.extraction.shape.deepgram.shape.baseUrl.optional(),
      }).optional(),
    }).optional(),
  }).optional(),
  connect: z.strictObject({
    email: z.strictObject({
      provider: ConnectLeafFields.email.shape.provider.optional(),
      imap: ConnectLeafFields.email.shape.imap,
    }).optional(),
  }).optional(),
  scan: z.strictObject({
    port: ScanLeafFields.port.optional(),
    rateLimitPerDay: ScanLeafFields.rateLimitPerDay.optional(),
    notifyEmail: ScanLeafFields.notifyEmail.optional(),
    posthogHost: ScanLeafFields.posthogHost.optional(),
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
  "artifacts.s3AccessKeyId": "SPEEDAI_S3_ACCESS_KEY_ID",
  "artifacts.s3SecretAccessKey": "SPEEDAI_S3_SECRET_ACCESS_KEY",
  "artifacts.deepgramApiKey": "SPEEDAI_ASR_API_KEY",
  "connect.imapPassword": "SPEEDAI_IMAP_PASSWORD",
  "scan.smtpUrl": "SPEEDAI_SCAN_SMTP_URL",
  "scan.secret": "SPEEDAI_SCAN_SECRET",
  "scan.posthogKey": "SPEEDAI_SCAN_POSTHOG_KEY",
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
