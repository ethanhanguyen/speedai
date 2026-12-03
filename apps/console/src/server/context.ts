// Server-side singleton for the console: settings once, one connection pool, the
// approval gateway wired from the same exported builders the reference app uses.
// All knobs come from typed settings — no inline numbers anywhere (invariant 3).
import {
  createApprovalGateway,
  createConsoleInboxChannel,
  createDelivery,
  createEmailChannel,
  createHumanLayerChannel,
  createHttpHumanLayerClient,
  createLogMailTransport,
  type ApprovalGateway,
  type DeliveryChannel,
} from "@speedai/approval";
import { connect } from "@speedai/audit";
import { loadSettings, type Settings } from "@speedai/config";
import type { Sql } from "postgres";

export interface ConsoleContext {
  settings: Settings;
  sql: Sql;
  gateway: ApprovalGateway;
  workspaceId: string;
}

/** One channel implementation per enabled channel — same wiring rules as the inbox app. */
function buildChannels(settings: Settings, sql: Sql): DeliveryChannel[] {
  const channels: DeliveryChannel[] = [];
  for (const name of settings.approval.enabledChannels) {
    switch (name) {
      case "console":
        channels.push(createConsoleInboxChannel({ sql }));
        break;
      case "email": {
        const email = settings.approval.email;
        if (email === undefined) {
          throw new Error("console: the email delivery channel is enabled but settings.approval.email is missing — fix the config");
        }
        channels.push(createEmailChannel({ transport: createLogMailTransport(settings), ownerAddress: email.ownerAddress, replyFolder: email.replyFolder }));
        break;
      }
      case "humanlayer": {
        const humanlayer = settings.approval.humanlayer;
        const apiKey = settings.approval.humanlayerApiKey;
        if (humanlayer === undefined || apiKey === undefined) {
          throw new Error("console: the humanlayer channel is enabled but settings.approval.humanlayer / SPEEDAI_HUMANLAYER_API_KEY are missing — fix the config");
        }
        channels.push(createHumanLayerChannel({ client: createHttpHumanLayerClient({ baseUrl: humanlayer.baseUrl, apiKey }) }));
        break;
      }
    }
  }
  return channels;
}

let cached: ConsoleContext | undefined;

/**
 * Build (or return the cached) console context. Settings load through
 * packages/config — the DSNs arrive via env (the only sanctioned secret path);
 * the migration role is not needed here: the console never mutates schema.
 */
export function consoleContext(): ConsoleContext {
  if (cached !== undefined) {
    return cached;
  }
  const { settings } = loadSettings();
  const sql = connect(settings.db.url);
  const gateway = createApprovalGateway({ settings, sql, delivery: createDelivery({ settings, channels: buildChannels(settings, sql) }) });
  cached = { settings, sql, gateway, workspaceId: settings.console.workspaceId };
  return cached;
}

/** Test seam: replace the singleton (embedded-Postgres tests inject their own context). */
export function setConsoleContext(context: ConsoleContext | undefined): void {
  cached = context;
}
