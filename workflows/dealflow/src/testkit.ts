// Shared harness plumbing (M5a): the world assembly, mock models, policy
// overrides, and the settle loop — ONE implementation used by both the harness
// CLI (harness.ts) and the integration tests. Zero API cost: mock models priced
// in config; the dealflow config slice stays at PACK DEFAULTS (the scenario
// ground truth is computed against those defaults).
//
// DBOS registers the runtime workflow once per process — a harness world is
// created once per process (vitest file or CLI run) and every scenario runs
// through it, exactly like the inbox reference app's tests.
import { MockLanguageModelV4 } from "ai/test";
import type { LanguageModelV4, LanguageModelV4GenerateResult } from "@ai-sdk/provider";
import { runHarness, type Grader, type HarnessReport, type Scenario } from "@speedai/quality";
import { loadSettings, type Settings, type SettingsOverrides } from "@speedai/config";
import { createRuntimeTestDb, type RuntimeTestDb } from "@speedai/runtime/testing";
import { buildDeckPdf, createDealflowApp, dealflowGraders, dealflowScenarios, MockDealSource, type DealflowApp, type LeadMessage } from "./index.ts";
import { decisionGrader, inconsistencyGrader, missingDataAskGrader, outreachApprovalGrader, outreachExecutedGrader, scoreGrader, verdictGrader } from "./graders.ts";

const SCENARIO_TIMEOUT_MS = 30_000;
const POLL_INTERVAL_MS = 100;
/** Monitor intervals are config-driven; the harness pins them past the run so ticks never interleave with scenarios. */
const HARNESS_MONITOR_INTERVAL_MS = 3_600_000;

const NARRATIVE_MOCK =
  "The deterministic triage facts above describe the opportunity; this narrative paragraph " +
  "was drafted by the mock model for the harness and carries no additional facts.";

function usage(inputTotal: number, outputTotal: number) {
  return {
    inputTokens: { total: inputTotal, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: outputTotal, text: undefined, reasoning: undefined },
  };
}

function narrativeResult(): LanguageModelV4GenerateResult {
  return {
    content: [{ type: "text", text: NARRATIVE_MOCK }],
    finishReason: { unified: "stop", raw: "stop" },
    usage: usage(120, 40),
    warnings: [],
  };
}

function mockModels(): Record<string, LanguageModelV4> {
  return {
    "mock-model": new MockLanguageModelV4({ modelId: "mock-model", doGenerate: narrativeResult() }),
    "mock-strong": new MockLanguageModelV4({ modelId: "mock-strong", doGenerate: narrativeResult() }),
  };
}

/** Workspace overrides that make one policy run comparable: priced mock models, explicit policy, live approval channel. The dealflow config slice itself stays at PACK DEFAULTS. */
function harnessOverrides(policy: "default" | "cost-capped" | "quality-max" | "cascade"): SettingsOverrides {
  return {
    runtime: {
      pricing: {
        models: {
          "mock-model": { version: "harness-v1", inputUsdPerMTok: 0.1, outputUsdPerMTok: 0.4 },
          "mock-strong": { version: "harness-v1", inputUsdPerMTok: 1, outputUsdPerMTok: 4 },
        },
      },
    },
    routing: {
      defaultPolicy: policy,
      policies: {
        default: { modelId: "mock-model" },
        "cost-capped": { modelId: "mock-model" },
        "quality-max": { modelId: "mock-strong" },
        cascade: { cheapModelId: "mock-model", strongModelId: "mock-strong", confidenceThreshold: 0.7 },
      },
    },
    approval: {
      enabledChannels: ["console", "email"],
      email: { ownerAddress: "owner@example.test", replyFolder: "Approvals" },
      roles: { owner: ["owner@example.test"] },
    },
    quality: {
      pollIntervalMs: HARNESS_MONITOR_INTERVAL_MS,
      harnessMinAccuracy: 1,
      harnessMaxCostPerScenarioUsd: 0.01,
    },
  };
}

/** The harness gates come from the same config the run used — never inline numbers. */
export function harnessThresholds() {
  const { settings } = loadSettings({
    env: { SPEEDAI_DATABASE_URL: "postgres://unused", SPEEDAI_DBOS_SYSTEM_URL: "postgres://unused" },
    workspace: harnessOverrides("default"),
  });
  return { minAccuracy: settings.quality.harnessMinAccuracy, maxCostPerScenarioUsd: settings.quality.harnessMaxCostPerScenarioUsd };
}

type HarnessPolicy = "default" | "cost-capped" | "quality-max" | "cascade";
type PackWorkflowName = "dealflow-triage" | "dealflow-baseline";

export interface HarnessWorld {
  app: DealflowApp;
  db: RuntimeTestDb;
  settings: Settings;
  workspaceId: string;
  source: MockDealSource;
  /** Run a scenario set end-to-end through the world and grade from the log. */
  run(scenarios: readonly Scenario[], workflow?: PackWorkflowName): Promise<HarnessReport>;
  close(): Promise<void>;
}

export async function createHarnessWorld(policy: HarnessPolicy): Promise<HarnessWorld> {
  const db = await createRuntimeTestDb();
  const { settings } = loadSettings({
    env: { SPEEDAI_DATABASE_URL: db.appUrl, SPEEDAI_DBOS_SYSTEM_URL: db.dbosSystemUrl },
    workspace: harnessOverrides(policy),
  });
  const source = new MockDealSource();
  const app: DealflowApp = createDealflowApp({
    settings,
    sql: db.appSql,
    migrationSql: db.adminSql,
    source,
    models: mockModels(),
  });
  await app.start();

  return {
    app,
    db,
    settings,
    workspaceId: app.workspaceId,
    source,
    async run(scenarios, workflow) {
      return runHarness({
        settings,
        sql: db.appSql,
        workspaceId: app.workspaceId,
        workflowName: workflow ?? "dealflow-triage",
        scenarios,
        // The baseline grades on the fair behavior subset (see baselineGraders).
        graders: workflow === "dealflow-baseline" ? baselineGraders() : dealflowGraders(),
        execute: {
          run: async (scenario) => {
            const lead = leadFrom(scenario);
            source.add(lead);
            const taskId = await app.submitLead(lead.id, ...(workflow !== undefined ? [{ workflow }] : []));
            await settleRun(app, db.appSql, taskId, scenario);
            return { taskId };
          },
        },
      });
    },
    async close() {
      await app.stop();
      await db.stop();
    },
  };
}

export function leadFrom(scenario: { input: Record<string, unknown> }): LeadMessage {
  const lead = scenario.input["lead"];
  if (typeof lead !== "object" || lead === null) {
    throw new Error("harness: scenario has no lead in its input — the scenario is malformed");
  }
  const record = lead as { id: string; from: string; subject: string; body: string; receivedAt: string };
  const deck = scenario.input["deck"];
  const attachments = Array.isArray(deck)
    ? [{ filename: "deck.pdf", contentType: "application/pdf", bytes: buildDeckPdf(deck.filter((line): line is string => typeof line === "string")) }]
    : [];
  return { id: record.id, from: record.from, subject: record.subject, body: record.body, receivedAt: record.receivedAt, folder: "Deals", attachments };
}

/** Drive one run to completion, answering info asks with the scenario's owner reply and approving action requests (the real email-channel gate path). */
export async function settleRun(app: DealflowApp, sql: import("postgres").Sql, taskId: string, scenario: { id: string; input: Record<string, unknown> }): Promise<void> {
  const deadline = Date.now() + SCENARIO_TIMEOUT_MS;
  const ownerReply = scenario.input["ownerReply"];
  const answer = typeof ownerReply === "string" && ownerReply.trim().length > 0 ? ownerReply : "Metrics: ARR $500k";
  for (;;) {
    const rows = await sql`SELECT status FROM runtime.tasks WHERE id = ${taskId}::uuid`;
    const status = (rows[0] as { status: string } | undefined)?.status;
    if (status === "completed" || status === "escalated") {
      return;
    }
    if (status === "running") {
      const pending = await sql`SELECT id, kind FROM approval.requests WHERE task_id = ${taskId} AND status = 'pending'`;
      for (const row of pending as unknown as { id: string; kind: string }[]) {
        const body = row.kind === "info" ? `${answer}\n` : "approve\n";
        app.mailbox.add({
          id: `approval-reply-${row.id}`,
          from: "owner@example.test",
          subject: `Re: [approval:${row.id}] dealflow-triage`,
          body,
          receivedAt: new Date().toISOString(),
          folder: "Approvals",
        });
      }
      if (pending.length > 0) {
        await app.processApprovalReplies();
      }
    }
    if (Date.now() > deadline) {
      throw new Error(`harness: scenario run ${taskId} (${scenario.id}) did not settle within ${String(SCENARIO_TIMEOUT_MS)}ms`);
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
}

/** CLI convenience: run the full 80-scenario harness in a fresh world (the CLI process owns one world). */
export async function runFullHarness(policy: HarnessPolicy, options?: { workflow?: PackWorkflowName }): Promise<HarnessReport> {
  const world = await createHarnessWorld(policy);
  try {
    return await world.run(dealflowScenarios(), options?.workflow);
  } finally {
    await world.close();
  }
}

/**
 * The baseline's FAIR grader subset: only the graders that compare BEHAVIOR
 * (decision, verdict, score, inconsistency flag, the ask, outreach). The pack's
 * structural trajectory/memo graders presuppose the pack's exact graph —
 * applying them to the naive agent would fail it uniformly and drown the trap
 * signal. With this subset the baseline passes what a lazy-but-plausible agent
 * genuinely gets right and fails exactly the planted traps.
 */
function baselineGraders(): Grader[] {
  return [
    decisionGrader("triage-decision"),
    verdictGrader("thesis-verdict"),
    scoreGrader("score-accuracy"),
    inconsistencyGrader("inconsistency-flag"),
    missingDataAskGrader("missing-data-ask"),
    outreachApprovalGrader("outreach-approval"),
    outreachExecutedGrader("outreach-executed"),
  ];
}
