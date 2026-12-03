// The inbox reference app (M1c + M2a): wires the mock email adapter, the triage
// and digest workflows, the approval gateway, and the delivery channels into one
// deployable unit. Every knob comes from the loaded settings — nothing is
// hardcoded at this layer.
import {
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
import { assertPricedModels } from "@speedai/routing";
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
   * Language model for the LLM classification path (mock in CI, provider in dev),
   * registered under the model id the routing policies select.
   */
  model?: LanguageModelV4;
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
  ingestInbox(): Promise<string[]>;
  /** Submit one digest run (the schedule trigger owns this in production). */
  triggerDigest(): Promise<string>;
  /** Process pending approval-reply emails once; returns applied decisions. */
  processApprovalReplies(): Promise<number>;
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

export function createInboxApp(options: InboxAppOptions): InboxApp {
  const config = loadInboxConfig(options.settings);
  const { workspaceId, folder, runHistoryDir } = config;

  const transport = options.approvalMailTransport ?? createLogMailTransport(options.settings);
  const delivery = createDelivery({ settings: options.settings, channels: buildChannels({ settings: options.settings, sql: options.sql, transport }) });
  const gateway: ApprovalGateway = createApprovalGateway({ settings: options.settings, sql: options.sql, delivery });
  const hostLog = createLogger(options.settings, { workspaceId });

  // Routing (M3): every policy-referenced model must be priced (fail at startup,
  // not mid-run). The app's model instance registers under its OWN model id —
  // the model.call events must name the model that actually ran. A routing
  // policy resolving an id with no instance fails loudly in the facade.
  assertPricedModels(options.settings);
  const models: Record<string, LanguageModelV4> = {};
  if (options.model !== undefined) {
    models[options.model.modelId] = options.model;
  }

  const triage = createTriageWorkflow({ adapter: options.adapter, settings: options.settings, config, transport });
  const digest = createDigestWorkflow({ settings: options.settings, sql: options.sql, config, delivery });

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
    ...(options.model !== undefined ? { models: { [options.model.modelId]: options.model } } : {}),
    ...(options.budgetGate !== undefined ? { budgetGate: options.budgetGate } : {}),
    ...(options.changes !== undefined ? { configChanges: options.changes } : {}),
  });

  const repliedTo = new Set<string>();
  let replyPoller: ReturnType<typeof setInterval> | null = null;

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
      hostLog.info({ workspaceId }, "inbox app started");
    },
    async stop() {
      if (replyPoller !== null) {
        clearInterval(replyPoller);
        replyPoller = null;
      }
      await runtime.stop();
      hostLog.info({ workspaceId }, "inbox app stopped");
    },
    async ingestInbox() {
      const messages = await options.adapter.list(folder);
      if (messages.length === 0) {
        return [];
      }
      const taskIds: string[] = [];
      for (const message of messages) {
        const { taskId } = await runtime.intake.submit({
          workspaceId,
          trigger: "emailInbound",
          title: `email: ${message.subject}`,
          payload: { workflow: "inbox-triage", emailId: message.id },
        });
        taskIds.push(taskId);
      }
      return taskIds;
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
  };
  return app;
}
