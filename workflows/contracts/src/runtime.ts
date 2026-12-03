// The contracts pack's runtime assembly (M5b): binds the workflow, the naive
// baseline, the approval gateway with its delivery channels, and the artifact
// store/extraction pipeline into one deployable unit — the same shape the inbox
// reference app and the dealflow pack use, built only from SDK public surfaces
// (the seam proof: the pack builds without touching any SDK package).
import {
  createApprovalGateway,
  createConsoleInboxChannel,
  createDelivery,
  createEmailChannel,
  createHttpHumanLayerClient,
  createHumanLayerChannel,
  createLogMailTransport,
  ownerNotifierFromDelivery,
  migrateApproval,
  processApprovalReply,
  type ApprovalGateway,
  type MailTransport,
} from "@speedai/approval";
import type { ApprovalChannel, ConfigChange, Settings } from "@speedai/config";
import { createLogger } from "@speedai/config";
import { createArtifactStore, createAsrExtractor, createLocalDriver, createS3Client, createS3Driver, createTextExtractors, type ArtifactDriver, type Extractors } from "@speedai/artifacts";
import { createRuntime, type Runtime, type TaskRunner } from "@speedai/runtime";
import type { Sql } from "postgres";
import { MockMailbox, type ContractSource } from "./contract.ts";
import { createContractsWorkflow } from "./workflow.ts";
import { createNaiveBaselineWorkflow } from "./baseline.ts";
import { loadContractsConfig, type ContractsConfig } from "./config.ts";

export interface ContractsAppOptions {
  settings: Settings;
  /** Loaded-settings change records → config.changed events at start (invariant 3). */
  changes?: readonly ConfigChange[];
  sql: Sql;
  migrationSql?: Sql;
  source: ContractSource;
  /** Outbound transport for approval-gated routing (log transport by default). */
  routingTransport?: MailTransport;
}

export interface ContractsApp {
  runtime: Runtime;
  config: ContractsConfig;
  workspaceId: string;
  start(): Promise<void>;
  stop(): Promise<void>;
  /** Submit one contract as a review task (workflow chosen by the caller). */
  submitContract(contractId: string, options?: { workflow?: "contracts-review" | "contracts-baseline" }): Promise<string>;
  /** Process pending approval-reply emails once; returns applied decisions. */
  processApprovalReplies(): Promise<number>;
  /** The mock mailbox the caller plays the owner through (approval replies, exactly as real mail). */
  mailbox: MockMailbox;
}

/** One channel implementation per enabled channel — a missing one fails loudly. */
function buildChannels(deps: { settings: Settings; sql: Sql; transport: MailTransport }): import("@speedai/approval").DeliveryChannel[] {
  const channels: import("@speedai/approval").DeliveryChannel[] = [];
  for (const name of deps.settings.approval.enabledChannels as readonly ApprovalChannel[]) {
    switch (name) {
      case "console":
        channels.push(createConsoleInboxChannel({ sql: deps.sql }));
        break;
      case "email": {
        const email = deps.settings.approval.email;
        if (email === undefined) {
          throw new Error("contracts: the email delivery channel is enabled but settings.approval.email is missing — fix the config");
        }
        channels.push(createEmailChannel({ transport: deps.transport, ownerAddress: email.ownerAddress, replyFolder: email.replyFolder }));
        break;
      }
      case "humanlayer": {
        const humanlayer = deps.settings.approval.humanlayer;
        const apiKey = deps.settings.approval.humanlayerApiKey;
        if (humanlayer === undefined || apiKey === undefined) {
          throw new Error("contracts: the humanlayer channel is enabled but settings.approval.humanlayer / SPEEDAI_HUMANLAYER_API_KEY are missing — fix the config");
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
        throw new Error("contracts: settings.artifacts.driver is local but settings.artifacts.local.rootDir is missing — fix the config");
      }
      return createLocalDriver({ rootDir: local.rootDir });
    }
    case "s3": {
      const s3 = artifacts.s3;
      if (s3 === undefined || artifacts.s3AccessKeyId === undefined || artifacts.s3SecretAccessKey === undefined) {
        throw new Error("contracts: settings.artifacts.driver is s3 but settings.artifacts.s3 / its env-carried keys are missing — fix the config");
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

/** The extraction pipeline from settings; the pack only needs the text extractors (contracts are PDF/docx), and the other slots fail loudly if ever hit. */
function createConfiguredExtractors(deps: { settings: Settings; sql: Sql; log: ReturnType<typeof createLogger> }): Extractors {
  const vlmModelId = deps.settings.artifacts.extraction.vlm.modelId;
  return {
    ...createTextExtractors(),
    image: {
      name: "vlm",
      extract: async () => {
        throw new Error(`contracts: extraction.vlm.modelId "${vlmModelId}" has no model instance — image contracts are out of this pack's scope, but the failure is loud, never silent`);
      },
    },
    audio: createAsrExtractor({ settings: deps.settings, apiKey: deps.settings.artifacts.deepgramApiKey }),
  };
}

export function createContractsApp(options: ContractsAppOptions): ContractsApp {
  const config = loadContractsConfig(options.settings);
  const { workspaceId } = config;
  const transport = options.routingTransport ?? createLogMailTransport(options.settings);
  const delivery = createDelivery({ settings: options.settings, channels: buildChannels({ settings: options.settings, sql: options.sql, transport }) });
  const gateway: ApprovalGateway = createApprovalGateway({ settings: options.settings, sql: options.sql, delivery });
  const hostLog = createLogger(options.settings, { workspaceId });

  const mailbox = new MockMailbox();
  const store = createArtifactStore({
    sql: options.sql,
    driver: createConfiguredArtifactDriver(options.settings),
    batchSize: options.settings.audit.insertBatchSize,
    maxUploadBytes: options.settings.artifacts.maxUploadBytes,
    log: hostLog,
  });

  const review = createContractsWorkflow({ settings: options.settings, source: options.source, transport, sql: options.sql, store, extractors: createConfiguredExtractors({ settings: options.settings, sql: options.sql, log: hostLog }) });
  const baseline = createNaiveBaselineWorkflow({ settings: options.settings, source: options.source, transport });

  const byName = new Map([
    ["contracts-review", review],
    ["contracts-baseline", baseline],
  ]);
  const runner: TaskRunner = async (task, ctx) => {
    const workflowName = task.payload["workflow"];
    if (typeof workflowName !== "string" || workflowName.length === 0) {
      throw new Error(`contracts: task ${task.taskId} has no "workflow" in its payload — intake must declare which workflow owns the task`);
    }
    const workflow = byName.get(workflowName);
    if (workflow === undefined) {
      throw new Error(`contracts: no workflow named "${workflowName}" — known workflows: ${[...byName.keys()].join(", ")}`);
    }
    const log = createLogger(options.settings, { workspaceId: task.workspaceId, taskId: task.taskId, runId: task.runId });
    log.info({ workflow: workflowName, trigger: task.trigger }, "contracts: dispatching task to workflow");
    await workflow.runner(task, ctx);
  };

  const runtime = createRuntime({
    settings: options.settings,
    sql: options.sql,
    runner,
    gate: gateway,
    notifier: ownerNotifierFromDelivery(delivery),
    ...(options.migrationSql !== undefined ? { migrationSql: options.migrationSql } : {}),
    ...(options.changes !== undefined ? { configChanges: options.changes } : {}),
  });

  const repliedTo = new Set<string>();
  const processApprovalReplies = async (): Promise<number> => {
    const replyFolder = options.settings.approval.email?.replyFolder;
    if (replyFolder === undefined) {
      return 0; // email channel disabled — no reply folder to watch
    }
    let applied = 0;
    for (const message of mailbox.list(replyFolder)) {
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

  const app: ContractsApp = {
    runtime,
    config,
    workspaceId,
    mailbox,
    async start() {
      if (options.migrationSql !== undefined) {
        await migrateApproval(options.migrationSql);
      }
      await runtime.start();
      hostLog.info({ workspaceId }, "contracts app started");
    },
    async stop() {
      await runtime.stop();
      hostLog.info({ workspaceId }, "contracts app stopped");
    },
    async submitContract(contractId, submitOptions) {
      const workflow = submitOptions?.workflow ?? "contracts-review";
      const { taskId } = await runtime.intake.submit({
        workspaceId,
        trigger: "emailInbound",
        title: `contract: ${contractId}`,
        payload: { workflow, contractId },
      });
      return taskId;
    },
    processApprovalReplies,
  };
  return app;
}
