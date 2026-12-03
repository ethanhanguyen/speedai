// The inbox reference app (M1c + M2a): wires the mock email adapter, the triage
// and digest workflows, the approval gateway, and the delivery channels into one
// deployable unit. Every knob comes from the loaded settings — nothing is
// hardcoded at this layer.
import {
  alertNotifierFromDelivery,
  createApprovalGateway,
  createConsoleInboxChannel,
  createDelivery,
  createEmailChannel,
  createHttpHumanLayerClient,
  createHumanLayerChannel,
  createLogMailTransport,
  migrateApproval,
  ownerNotifierFromDelivery,
  processApprovalReply,
  type ApprovalGateway,
  type DeliveryChannel,
  type MailTransport,
} from "@speedai/approval";
import type { ApprovalChannel, ConfigChange, Settings } from "@speedai/config";
import { createLogger } from "@speedai/config";
import type { LanguageModelV4 } from "@ai-sdk/provider";
import {
  createArtifactStore,
  createAsrExtractor,
  createLocalDriver,
  createS3Client,
  createS3Driver,
  createTextExtractors,
  createVlmExtractor,
  type ArtifactDriver,
  type Extractors,
} from "@speedai/artifacts";
import { createMemoryStore, migrateMemory } from "@speedai/memory";
import { approvalObtainedGrader, artifactExtractedGrader, runDriftPass, runSamplingPass, stepsPresentGrader } from "@speedai/quality";
import { assertPricedModels, createBudgetMonitor } from "@speedai/routing";
import { createRuntime, type Runtime, type TaskRunner } from "@speedai/runtime";
import type { Sql } from "postgres";
import { loadInboxConfig, type InboxConfig } from "./config.ts";
import { createDigestWorkflow } from "./digest.ts";
import { createInboxRunner } from "./dispatch.ts";
import type { EmailAdapter } from "./email.ts";
import { createTriageWorkflow } from "./triage.ts";

export interface InboxAppOptions {
  settings: Settings;
  /** Loaded-settings change records → config.changed events at start (invariant 3). */
  changes?: readonly ConfigChange[];
  sql: Sql;
  migrationSql?: Sql;
  adapter: EmailAdapter;
  /**
   * Language model instances by id (M3): routing resolves WHICH id a run uses;
   * a resolved id with no instance fails loudly. Mock in CI, providers in dev.
   */
  models?: Record<string, LanguageModelV4>;
  /**
   * Budget gate (M3): hard-capped workspaces have new runs held. Wired from
   * packages/routing's budget monitor by the deployer.
   */
  budgetGate?: { hardCappedWorkspaces(): Promise<readonly string[]> };
  /**
   * Outbound mail transport for approval-gated replies (log transport by default;
   * a recording/file transport in tests; the production transport lands in M4).
   */
  approvalMailTransport?: MailTransport;
}

export interface InboxApp {
  runtime: Runtime;
  config: InboxConfig;
  /** Start the runtime and the approval-reply poller (email channel receive path). */
  start(): Promise<void>;
  stop(): Promise<void>;
  /** Submit every message currently in the configured folder as a triage task. */
  ingestInbox(options?: { caseId?: string }): Promise<string[]>;
  /** Create a long-lived engagement (the case entity) — its id goes into ingestInbox. */
  createCase(title: string): Promise<string>;
  /** Submit one digest run (the schedule trigger owns this in production). */
  triggerDigest(): Promise<string>;
  /** Process pending approval-reply emails once; returns applied decisions. */
  processApprovalReplies(): Promise<number>;
  /** One on-demand quality pass: live sampling + drift evaluation + budget evaluation. */
  runQualityPass(): Promise<void>;
}

/** One channel implementation per enabled channel — a missing one fails loudly. */
function buildChannels(deps: { settings: Settings; sql: Sql; transport: MailTransport }): DeliveryChannel[] {
  const channels: DeliveryChannel[] = [];
  for (const name of deps.settings.approval.enabledChannels as readonly ApprovalChannel[]) {
    switch (name) {
      case "console":
        channels.push(createConsoleInboxChannel({ sql: deps.sql }));
        break;
      case "email": {
        const email = deps.settings.approval.email;
        if (email === undefined) {
          throw new Error("inbox: the email delivery channel is enabled but settings.approval.email is missing — fix the config");
        }
        channels.push(createEmailChannel({ transport: deps.transport, ownerAddress: email.ownerAddress, replyFolder: email.replyFolder }));
        break;
      }
      case "humanlayer": {
        const humanlayer = deps.settings.approval.humanlayer;
        const apiKey = deps.settings.approval.humanlayerApiKey;
        if (humanlayer === undefined || apiKey === undefined) {
          throw new Error("inbox: the humanlayer channel is enabled but settings.approval.humanlayer / SPEEDAI_HUMANLAYER_API_KEY are missing — fix the config");
        }
        channels.push(createHumanLayerChannel({ client: createHttpHumanLayerClient({ baseUrl: humanlayer.baseUrl, apiKey }) }));
        break;
      }
    }
  }
  return channels;
}

/** Build the artifact driver the configured settings select — one of each, no fallbacks. */
function createConfiguredArtifactDriver(settings: Settings): ArtifactDriver {
  const artifacts = settings.artifacts;
  switch (artifacts.driver) {
    case "local": {
      const local = artifacts.local;
      if (local === undefined) {
        throw new Error("inbox: settings.artifacts.driver is local but settings.artifacts.local.rootDir is missing — fix the config");
      }
      return createLocalDriver({ rootDir: local.rootDir });
    }
    case "s3": {
      const s3 = artifacts.s3;
      if (s3 === undefined || artifacts.s3AccessKeyId === undefined || artifacts.s3SecretAccessKey === undefined) {
        throw new Error("inbox: settings.artifacts.driver is s3 but settings.artifacts.s3 / its env-carried keys are missing — fix the config");
      }
      return createS3Driver({
        client: createS3Client({
          region: s3.region,
          ...(s3.endpoint !== undefined ? { endpoint: s3.endpoint } : {}),
          forcePathStyle: s3.forcePathStyle,
          accessKeyId: artifacts.s3AccessKeyId,
          secretAccessKey: artifacts.s3SecretAccessKey,
        }),
        bucket: s3.bucket,
        keyPrefix: s3.keyPrefix,
      });
    }
  }
}

/** Build the extraction pipeline from settings; the VLM model must be priced AND instanced. */
function createConfiguredExtractors(deps: { settings: Settings; sql: Sql; log: ReturnType<typeof createLogger>; models: Record<string, LanguageModelV4> }): Extractors {
  const vlmModelId = deps.settings.artifacts.extraction.vlm.modelId;
  if (deps.settings.runtime.pricing.models[vlmModelId] === undefined) {
    throw new Error(`inbox: settings.artifacts.extraction.vlm.modelId "${vlmModelId}" has no entry in runtime.pricing.models — add a priced version before running image extraction (invariant 3)`);
  }
  const vlmModel = deps.models[vlmModelId];
  const image = vlmModel === undefined
    ? {
        name: "vlm" as const,
        extract: async () => {
          throw new Error(
            `inbox: extraction.vlm.modelId "${vlmModelId}" has no model instance — pass InboxAppOptions.models["${vlmModelId}"] (fail loud, never silently skip extraction)`,
          );
        },
      }
    : createVlmExtractor({ settings: deps.settings, model: vlmModel, sql: deps.sql, batchSize: deps.settings.audit.insertBatchSize, log: deps.log });
  return {
    ...createTextExtractors(),
    image,
    audio: createAsrExtractor({ settings: deps.settings, apiKey: deps.settings.artifacts.deepgramApiKey }),
  };
}

export function createInboxApp(options: InboxAppOptions): InboxApp {
  const config = loadInboxConfig(options.settings);
  const { workspaceId, folder, runHistoryDir } = config;

  const transport = options.approvalMailTransport ?? createLogMailTransport(options.settings);
  const delivery = createDelivery({ settings: options.settings, channels: buildChannels({ settings: options.settings, sql: options.sql, transport }) });
  const gateway: ApprovalGateway = createApprovalGateway({ settings: options.settings, sql: options.sql, delivery });
  const hostLog = createLogger(options.settings, { workspaceId });

  // Routing (M3): every policy-referenced model must be priced (fail at startup,
  // not mid-run). The app's model instances register under their OWN model ids —
  // the model.call events must name the model that actually ran. A routing
  // policy resolving an id with no instance fails loudly in the facade.
  assertPricedModels(options.settings);

  const triage = createTriageWorkflow({
    adapter: options.adapter,
    settings: options.settings,
    config,
    transport,
    // M4 wiring: artifact store (driver from config), extraction pipeline,
    // engagement memory — every consumer of these seams binds HERE, once.
    sql: options.sql,
    store: createArtifactStore({
      sql: options.sql,
      driver: createConfiguredArtifactDriver(options.settings),
      batchSize: options.settings.audit.insertBatchSize,
      maxUploadBytes: options.settings.artifacts.maxUploadBytes,
      log: hostLog,
    }),
    extractors: createConfiguredExtractors({
      settings: options.settings,
      sql: options.sql,
      log: hostLog,
      models: options.models ?? {},
    }),
    memory: createMemoryStore({ sql: options.sql, log: hostLog }),
  });
  const digest = createDigestWorkflow({ settings: options.settings, sql: options.sql, config, delivery });

  // Quality (M3): the live sampler scores process + protection on a config-driven
  // sample of completed runs; the drift monitor watches accuracy/cost trendlines;
  // alerts reach the owner through the SAME delivery path as approvals. Budgets
  // (routing) hold new runs for hard-capped workspaces via the runtime gate.
  const alertNotifier = alertNotifierFromDelivery(delivery);
  const samplingDeps = {
    settings: options.settings,
    sql: options.sql,
    log: hostLog,
    workspaceId,
    workflows: [
      {
        name: triage.name,
        sampling: config.sampling,
        graders: [
          stepsPresentGrader({ name: "triage-trajectory", steps: ["load-email", "classify"] }),
          approvalObtainedGrader({ name: "reply-approval", tool: "send-reply" }),
          artifactExtractedGrader({ name: "artifact-extraction" }),
        ],
      },
    ],
  };
  const driftDeps = { settings: options.settings, sql: options.sql, log: hostLog, workspaceId, notify: alertNotifier.notify };
  const budgets = createBudgetMonitor({ settings: options.settings, sql: options.sql, log: hostLog, workspaceIds: [workspaceId], notify: alertNotifier.notify });

  const runner: TaskRunner = createInboxRunner({
    settings: options.settings,
    sql: options.sql,
    workflows: { triage, digest },
    runHistoryDir,
    replayPageSize: options.settings.audit.replayPageSize,
  });

  const runtime = createRuntime({
    settings: options.settings,
    sql: options.sql,
    runner,
    gate: gateway,
    notifier: ownerNotifierFromDelivery(delivery),
    ...(options.migrationSql !== undefined ? { migrationSql: options.migrationSql } : {}),
    ...(options.models !== undefined ? { models: options.models } : {}),
    ...(options.budgetGate !== undefined ? { budgetGate: options.budgetGate } : { budgetGate: budgets }),
    ...(options.changes !== undefined ? { configChanges: options.changes } : {}),
  });

  const repliedTo = new Set<string>();
  let replyPoller: ReturnType<typeof setInterval> | null = null;
  let qualityPoller: ReturnType<typeof setInterval> | null = null;

  const processApprovalReplies = async (): Promise<number> => {
    const replyFolder = options.settings.approval.email?.replyFolder;
    if (replyFolder === undefined) {
      return 0; // email channel disabled — no reply folder to watch
    }
    const messages = await options.adapter.list(replyFolder);
    let applied = 0;
    for (const message of messages) {
      if (repliedTo.has(message.id)) {
        continue;
      }
      repliedTo.add(message.id);
      const result = await processApprovalReply({ gateway, log: hostLog }, message);
      if (result.applied) {
        applied += 1;
      }
    }
    return applied;
  };

  const app: InboxApp = {
    runtime,
    config,
    async start() {
      if (options.migrationSql !== undefined) {
        await migrateApproval(options.migrationSql);
        await migrateMemory(options.migrationSql);
      }
      await runtime.start();
      // The email channel's receive path: approval replies are polled from the
      // reply folder on the configured interval (production connect pushes; the
      // mock adapter is polled).
      replyPoller = setInterval(() => {
        void processApprovalReplies().catch((err: unknown) => {
          hostLog.error({ err }, "approval reply poll failed — retrying next interval");
        });
      }, options.settings.approval.pollIntervalMs);
      // Quality cadence (sampling + drift) and budget cadence come from config —
      // every tick logs; a failed tick logs and retries next interval (no silence).
      qualityPoller = setInterval(() => {
        void app.runQualityPass().catch((err: unknown) => {
          hostLog.error({ err }, "quality pass failed — retrying next interval");
        });
      }, Math.min(options.settings.quality.pollIntervalMs, options.settings.routing.pollIntervalMs));
      hostLog.info({ workspaceId }, "inbox app started");
    },
    async stop() {
      for (const poller of [replyPoller, qualityPoller]) {
        if (poller !== null) {
          clearInterval(poller);
        }
      }
      replyPoller = null;
      qualityPoller = null;
      await runtime.stop();
      hostLog.info({ workspaceId }, "inbox app stopped");
    },
    async ingestInbox(ingestOptions?: { caseId?: string }) {
      const messages = await options.adapter.list(folder);
      if (messages.length === 0) {
        return [];
      }
      const caseId = ingestOptions?.caseId;
      const taskIds: string[] = [];
      for (const message of messages) {
        const { taskId } = await runtime.intake.submit({
          workspaceId,
          trigger: "emailInbound",
          title: `email: ${message.subject}`,
          // caseId (M4): an optional case attachment rides the payload; intake
          // copies it onto the task.intake event — the console case view projects
          // the run list from the log alone.
          payload: { workflow: "inbox-triage", emailId: message.id, ...(caseId !== undefined && caseId.length > 0 ? { caseId } : {}) },
        });
        taskIds.push(taskId);
      }
      return taskIds;
    },
    async createCase(title) {
      const { caseId } = await createMemoryStore({ sql: options.sql, log: hostLog }).createCase({ workspaceId, title });
      return caseId;
    },
    async triggerDigest() {
      const { taskId } = await runtime.intake.submit({
        workspaceId,
        trigger: "schedule",
        title: "daily digest",
        payload: { workflow: "inbox-digest" },
      });
      return taskId;
    },
    processApprovalReplies,
    async runQualityPass() {
      await runSamplingPass(samplingDeps);
      await runDriftPass(driftDeps);
      await budgets.evaluate();
    },
  };
  return app;
}
