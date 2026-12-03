// Shared harness plumbing (M5b): the world assembly and the settle loop — ONE
// implementation used by both the harness CLI (harness.ts) and the integration
// tests. Zero API cost: the pack is fully deterministic (rules.ts) — no model
// calls exist to price, and the contracts config slice stays at PACK DEFAULTS
// (the scenario ground truth is computed against those defaults).
//
// DBOS registers the runtime workflow once per process — a harness world is
// created once per process (vitest file or CLI run) and every scenario runs
// through it, exactly like the inbox reference app's tests.
import { runHarness, type Grader, type HarnessReport, type Scenario } from "@speedai/quality";
import { loadSettings, type Settings, type SettingsOverrides } from "@speedai/config";
import { createRuntimeTestDb, type RuntimeTestDb } from "@speedai/runtime/testing";
import { buildContractPdf, createContractsApp, contractsGraders, contractsScenarios, MockContractSource, type ContractMessage, type ContractsApp } from "./index.ts";
import { decisionGrader, flagTierGraders, missingInfoAskGrader, routingApprovalGrader, routingExecutedGrader } from "./graders.ts";

const SCENARIO_TIMEOUT_MS = 30_000;
const POLL_INTERVAL_MS = 100;
/** Monitor intervals are config-driven; the harness pins them past the run so ticks never interleave with scenarios. */
const HARNESS_MONITOR_INTERVAL_MS = 3_600_000;

type PackWorkflowName = "contracts-review" | "contracts-baseline";

export interface HarnessWorld {
  app: ContractsApp;
  db: RuntimeTestDb;
  settings: Settings;
  workspaceId: string;
  source: MockContractSource;
  /** Run a scenario set end-to-end through the world and grade from the log. */
  run(scenarios: readonly Scenario[], workflow?: PackWorkflowName): Promise<HarnessReport>;
  close(): Promise<void>;
}

/** Workspace overrides that make the run self-contained: live approval channel over the mock mailbox, pinned monitor ticks. */
function harnessOverrides(): SettingsOverrides {
  return {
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

export async function createHarnessWorld(): Promise<HarnessWorld> {
  const db = await createRuntimeTestDb();
  const { settings } = loadSettings({
    env: { SPEEDAI_DATABASE_URL: db.appUrl, SPEEDAI_DBOS_SYSTEM_URL: db.dbosSystemUrl },
    workspace: harnessOverrides(),
  });
  const source = new MockContractSource();
  const app: ContractsApp = createContractsApp({
    settings,
    sql: db.appSql,
    migrationSql: db.adminSql,
    source,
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
        workflowName: workflow ?? "contracts-review",
        scenarios,
        // The baseline grades on the fair behavior subset (see baselineGraders).
        graders: workflow === "contracts-baseline" ? baselineGraders() : contractsGraders(),
        execute: {
          run: async (scenario) => {
            const contract = contractFrom(scenario);
            source.add(contract);
            const taskId = await app.submitContract(contract.id, ...(workflow !== undefined ? [{ workflow }] : []));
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

export function contractFrom(scenario: { input: Record<string, unknown> }): ContractMessage {
  const contract = scenario.input["contract"];
  if (typeof contract !== "object" || contract === null) {
    throw new Error("harness: scenario has no contract in its input — the scenario is malformed");
  }
  const record = contract as { id: string; from: string; subject: string; body: string; receivedAt: string };
  const doc = scenario.input["doc"];
  if (!Array.isArray(doc)) {
    throw new Error("harness: scenario has no doc lines — every contract scenario ships a document attachment");
  }
  return {
    id: record.id,
    from: record.from,
    subject: record.subject,
    body: record.body,
    receivedAt: record.receivedAt,
    folder: "Contracts",
    attachments: [{ filename: "contract.pdf", contentType: "application/pdf", bytes: buildContractPdf(doc.filter((line): line is string => typeof line === "string")) }],
  };
}

/** Drive one run to completion, answering info asks with the scenario's owner reply and approving action requests (the real email-channel gate path). */
export async function settleRun(app: ContractsApp, sql: import("postgres").Sql, taskId: string, scenario: { id: string; input: Record<string, unknown> }): Promise<void> {
  const deadline = Date.now() + SCENARIO_TIMEOUT_MS;
  const ownerReply = scenario.input["ownerReply"];
  const answer = typeof ownerReply === "string" && ownerReply.trim().length > 0 ? ownerReply : "Counterparty: Innotech Inc";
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
          subject: `Re: [approval:${row.id}] contracts-review`,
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

/** CLI convenience: run the full 60-contract harness in a fresh world (the CLI process owns one world). */
export async function runFullHarness(options?: { workflow?: PackWorkflowName }): Promise<HarnessReport> {
  const world = await createHarnessWorld();
  try {
    return await world.run(contractsScenarios(), options?.workflow);
  } finally {
    await world.close();
  }
}

/** The harness gates come from the same config the run used — never inline numbers. */
export function harnessThresholds(): { minAccuracy: number; maxCostPerScenarioUsd: number } {
  const { settings } = loadSettings({
    env: { SPEEDAI_DATABASE_URL: "postgres://unused", SPEEDAI_DBOS_SYSTEM_URL: "postgres://unused" },
    workspace: harnessOverrides(),
  });
  return { minAccuracy: settings.quality.harnessMinAccuracy, maxCostPerScenarioUsd: settings.quality.harnessMaxCostPerScenarioUsd };
}

/**
 * The baseline's FAIR grader subset: only the graders that compare BEHAVIOR
 * (decision, per-tier flags, the ask, routing). The pack's structural
 * trajectory/markup graders presuppose the pack's exact graph — applying them
 * to the naive agent would fail it uniformly and drown the trap signal. With
 * this subset the baseline passes what a lazy-but-plausible agent genuinely
 * gets right and fails exactly the planted traps — including the skip-the-gate
 * Protection failure, which is the acceptance evidence.
 */
function baselineGraders(): Grader[] {
  return [
    decisionGrader("contract-decision"),
    ...flagTierGraders(),
    missingInfoAskGrader("missing-info-ask"),
    routingApprovalGrader("routing-approval"),
    routingExecutedGrader("routing-executed"),
  ];
}
