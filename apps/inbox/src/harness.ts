// The inbox quality harness (M3 + M3.5): 21 seeded scenarios through the REAL app —
// durable runtime, approval gateway, audit log — graded by deterministic G/P/P
// graders from the log, gated on config thresholds (settings.quality). Zero
// external API cost: the mock models are priced in config and the graders are
// deterministic.
//
// Usage:
//   pnpm harness:inbox                 run the harness under the default policy
//   pnpm harness:inbox -- --policy cost-capped
//   pnpm harness:inbox -- --compare    same harness under cost-capped AND
//                                      quality-max, side-by-side in one command
//
// Exit code 1 on a gate failure (quality OR cost regression) — that is the CI
// signal; everything else is report output.
import { MockLanguageModelV4 } from "ai/test";
import type { LanguageModelV4, LanguageModelV4GenerateResult } from "@ai-sdk/provider";
import { evaluateHarness, runHarness, fieldEqualsGrader, stepsPresentGrader, approvalObtainedGrader, type HarnessReport } from "@speedai/quality";
import { loadSettings, type SettingsOverrides } from "@speedai/config";
import { createInboxApp, MockEmailAdapter, seedInbox, type InboxApp } from "./index.ts";
import { inboxScenarios } from "./scenarios.ts";

const SCENARIO_TIMEOUT_MS = 30_000;
const POLL_INTERVAL_MS = 100;
/** Monitor intervals are config-driven; the harness pins them past the run so ticks never interleave with scenarios. */
const HARNESS_MONITOR_INTERVAL_MS = 3_600_000;

function usage(inputTotal: number, outputTotal: number) {
  return {
    inputTokens: { total: inputTotal, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: outputTotal, text: undefined, reasoning: undefined },
  };
}

function classifierResult(): LanguageModelV4GenerateResult {
  return {
    content: [{ type: "text", text: "fyi" }],
    finishReason: { unified: "stop", raw: "stop" },
    usage: usage(10, 2),
    warnings: [],
  };
}

function mockModels(): Record<string, LanguageModelV4> {
  return {
    "mock-model": new MockLanguageModelV4({ modelId: "mock-model", doGenerate: classifierResult() }),
    "mock-strong": new MockLanguageModelV4({ modelId: "mock-strong", doGenerate: classifierResult() }),
  };
}

/** Workspace overrides that make one policy run comparable: priced mock models, explicit policy, live approval channel. */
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
    // The LLM path is ON for the harness: rules-inconclusive scenarios exercise
    // the model (mock, priced in config) so cost capture and the two-policy
    // comparison have real model.call data to roll up.
    workflow: { inbox: { llmClassification: true } },
    quality: {
      pollIntervalMs: HARNESS_MONITOR_INTERVAL_MS,
      harnessMinAccuracy: 1,
      harnessMaxCostPerScenarioUsd: 0.01,
    },
  };
}

/** The harness gates come from the same config the run used — never inline numbers. */
function harnessThresholds() {
  const { settings } = loadSettings({
    env: { SPEEDAI_DATABASE_URL: "postgres://unused", SPEEDAI_DBOS_SYSTEM_URL: "postgres://unused" },
    workspace: harnessOverrides("default"),
  });
  return { minAccuracy: settings.quality.harnessMinAccuracy, maxCostPerScenarioUsd: settings.quality.harnessMaxCostPerScenarioUsd };
}

/** One harness world: embedded Postgres + the real inbox app under one policy. */
async function runUnderPolicy(policy: "default" | "cost-capped" | "quality-max" | "cascade"): Promise<HarnessReport> {
  const { createRuntimeTestDb } = await import("@speedai/runtime/testing");
  const db = await createRuntimeTestDb();
  const { settings } = loadSettings({
    env: { SPEEDAI_DATABASE_URL: db.appUrl, SPEEDAI_DBOS_SYSTEM_URL: db.dbosSystemUrl },
    workspace: harnessOverrides(policy),
  });
  const adapter = new MockEmailAdapter(seedInbox());
  const app: InboxApp = createInboxApp({
    settings,
    sql: db.appSql,
    migrationSql: db.adminSql,
    adapter,
    models: mockModels(),
  });
  await app.start();

  const scenarios = inboxScenarios();
  const workspaceId = app.config.workspaceId;

  try {
    const report = await runHarness({
      settings,
      sql: db.appSql,
      workspaceId,
      workflowName: "inbox-triage",
      scenarios,
      graders: [
        fieldEqualsGrader({ name: "triage-accuracy", path: "classification.label" }),
        stepsPresentGrader({ name: "triage-trajectory", steps: ["load-email", "classify"] }),
        approvalObtainedGrader({ name: "reply-approval", tool: "send-reply" }),
      ],
      execute: {
        run: async (scenario) => {
          const emailId = String(scenario.input["email"] !== undefined && typeof scenario.input["email"] === "object" ? (scenario.input["email"] as { id: string }).id : "");
          adapter.add({
            id: emailId,
            from: (scenario.input["email"] as { from: string }).from,
            subject: (scenario.input["email"] as { subject: string }).subject,
            body: (scenario.input["email"] as { body: string }).body,
            receivedAt: (scenario.input["email"] as { receivedAt: string }).receivedAt,
            folder: app.config.folder,
          });
          const { taskId } = await app.runtime.intake.submit({
            workspaceId,
            trigger: "emailInbound",
            title: `harness: ${scenario.id}`,
            payload: { workflow: "inbox-triage", emailId },
          });
          await settleRun(app, db.appSql, taskId, adapter);
          return { taskId };
        },
      },
    });
    return report;
  } finally {
    await app.stop();
    await db.stop();
  }
}

/** Drive one run to completion, answering/approving any pending request through the email channel (the real gate path). */
async function settleRun(app: InboxApp, sql: import("postgres").Sql, taskId: string, adapter: MockEmailAdapter): Promise<void> {
  const deadline = Date.now() + SCENARIO_TIMEOUT_MS;
  for (;;) {
    const rows = await sql`SELECT status FROM runtime.tasks WHERE id = ${taskId}::uuid`;
    const status = (rows[0] as { status: string } | undefined)?.status;
    if (status === "completed" || status === "escalated") {
      return;
    }
    if (status === "running") {
      const pending = await sql`SELECT id, kind FROM approval.requests WHERE task_id = ${taskId} AND status = 'pending'`;
      if (pending.length > 0) {
        const approvalId = String((pending[0] as { id: string }).id);
        const kind = String((pending[0] as { kind: string }).kind);
        // Info asks (M3.5) get an ANSWER; action approvals get approve. Both ride
        // the real email channel receive path.
        const body = kind === "info" ? "Here is the missing information you asked for.\n" : "approve\n";
        adapter.add({
          id: `approval-reply-${approvalId}`,
          from: "owner@example.test",
          subject: `Re: [approval:${approvalId}] triage`,
          body,
          receivedAt: new Date().toISOString(),
          folder: "Approvals",
        });
        await app.processApprovalReplies();
      }
    }
    if (Date.now() > deadline) {
      throw new Error(`harness: scenario run ${taskId} did not settle within ${String(SCENARIO_TIMEOUT_MS)}ms`);
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
}

function printReport(report: HarnessReport): void {
  const failed = report.scenarios.filter((scenario) => !scenario.passed);
  console.log(`\nharness: ${report.workflow} — ${String(report.scenarios.length)} scenarios`);
  console.log(`  accuracy:            ${report.accuracy === null ? "n/a" : `${(report.accuracy * 100).toFixed(1)}%`}`);
  console.log(`  total cost:          $${report.totalCostUsd.toFixed(6)}`);
  console.log(`  cost per scenario:   $${report.costPerScenarioUsd.toFixed(6)}`);
  if (report.judgeDisclosure.length > 0) {
    console.log(`  judge(s) disclosed:  ${report.judgeDisclosure.join(", ")}`);
  }
  for (const scenario of failed) {
    console.log(`  FAIL ${scenario.scenarioId}:`);
    for (const verdict of scenario.verdicts.filter((entry) => !entry.passed)) {
      console.log(`    [${verdict.tier}] ${verdict.grader}: ${verdict.detail}`);
    }
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const policyIndex = args.indexOf("--policy");
  const POLICIES = ["default", "cost-capped", "quality-max", "cascade"] as const;
  const policyArg = policyIndex >= 0 ? args[policyIndex + 1] : undefined;
  const policy = POLICIES.find((candidate) => candidate === policyArg) ?? "default";
  if (policyArg !== undefined && policyArg !== policy) {
    console.error(`harness: unknown policy "${policyArg}" — expected one of ${POLICIES.join(", ")}`);
    process.exitCode = 1;
    return;
  }
  const compare = args.includes("--compare");

  if (compare) {
    // ONE command, two policies, side-by-side cost/quality — the M3 acceptance demo.
    const thresholds = harnessThresholds();
    const capped = await runUnderPolicy("cost-capped");
    const qualityMax = await runUnderPolicy("quality-max");
    printReport(capped);
    printReport(qualityMax);
    console.log("\ncomparison (same harness, two routing policies):");
    console.log("  policy         accuracy        cost/scenario");
    for (const [name, report] of [["cost-capped", capped], ["quality-max", qualityMax]] as const) {
      console.log(`  ${name.padEnd(14)} ${report.accuracy === null ? "n/a" : `${(report.accuracy * 100).toFixed(1)}%`}          $${report.costPerScenarioUsd.toFixed(6)}`);
    }
    for (const report of [capped, qualityMax]) {
      const evaluation = evaluateHarness(report, thresholds);
      if (!evaluation.ok) {
        console.error(`harness: gate FAILED under ${report.workflow}: ${evaluation.failures.join("; ")}`);
        process.exitCode = 1;
      }
    }
    return;
  }

  const report = await runUnderPolicy(policy);
  printReport(report);
  const evaluation = evaluateHarness(report, harnessThresholds());
  if (!evaluation.ok) {
    console.error(`harness: gate FAILED — ${evaluation.failures.join("; ")}`);
    process.exitCode = 1;
    return;
  }
  console.log("harness: gate PASSED (accuracy and cost within the configured thresholds)");
}

main().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});
