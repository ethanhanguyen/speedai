// Scenario harness runner (M3): runs seeded scenarios end-to-end against the
// workflow, grades every run FROM THE AUDIT LOG with the workflow's graders,
// emits eval.verdict for every verdict (the same event type the live sampler
// emits — one grading vocabulary, invariants 1 and 2), and captures cost and
// latency per scenario. The evaluate() gate is what CI fails on.
import { appendEvents, asTypedEvents, readEvents, type AuditEventInput, type AuditEventRecord } from "@speedai/audit";
import { createLogger, type Logger, type Settings } from "@speedai/config";
import type { Sql } from "postgres";
import { type Grader, type GraderVerdict } from "./graders.ts";
import type { Scenario } from "./scenarios.ts";

// Report-format precision — presentation, not domain thresholds (costs and
// gates themselves come from settings). Shared with the drift monitor's messages.
export const USD_REPORT_DECIMALS = 4;

/** One grading vocabulary for harness and live sampler (registry: eval.verdict). */
export function evalVerdictEvent(deps: { workspaceId: string; taskId: string; grader: string; verdict: GraderVerdict; scenarioId?: string | null }): AuditEventInput {
  return {
    type: "eval.verdict",
    workspaceId: deps.workspaceId,
    taskId: deps.taskId,
    runId: `run_${deps.taskId}`,
    payload: {
      grader: deps.grader,
      score: deps.verdict.score,
      passed: deps.verdict.passed,
      ...(deps.scenarioId !== undefined && deps.scenarioId !== null ? { scenarioId: deps.scenarioId } : {}),
    },
  };
}

/** App-provided execution: run one scenario end-to-end through the real workflow. */
export interface HarnessExecution {
  run(scenario: Scenario): Promise<{ taskId: string }>;
}

export interface HarnessDeps {
  settings: Settings;
  sql: Sql;
  workspaceId: string;
  workflowName: string;
  scenarios: readonly Scenario[];
  graders: readonly Grader[];
  execute: HarnessExecution;
  log?: Logger | undefined;
}

export interface ScenarioReport {
  scenarioId: string;
  passed: boolean;
  verdicts: { grader: string; tier: string; passed: boolean; score: number; detail: string }[];
  /** Sum of model.call USD across the run — from the log, never self-reported. */
  costUsd: number;
  /** intake → last event, from log timestamps. */
  latencyMs: number;
}

export interface HarnessReport {
  workflow: string;
  scenarios: ScenarioReport[];
  /** Fraction of scenarios where every grader passed; null with zero scenarios. */
  accuracy: number | null;
  totalCostUsd: number;
  costPerScenarioUsd: number;
  /** Judge identities that produced verdicts, for disclosure in every report. */
  judgeDisclosure: string[];
}

/**
 * Run the full harness. Scenarios execute sequentially in their given order —
 * determinism over speed; the harness is a gate, not a benchmark. Every verdict
 * is emitted to the audit log as eval.verdict (scenarioId attached), so the
 * console's quality card and the drift monitor consume harness runs through the
 * same event stream as live samples.
 */
export async function runHarness(deps: HarnessDeps): Promise<HarnessReport> {
  const log = deps.log ?? createLogger(deps.settings, { workspaceId: deps.workspaceId });
  const batchSize = deps.settings.audit.insertBatchSize;
  const reports: ScenarioReport[] = [];
  const judges = new Set<string>();

  for (const scenario of deps.scenarios) {
    const startedAt = Date.now();
    const { taskId } = await deps.execute.run(scenario);
    const transcript = await replayTranscript(deps.sql, deps.settings, deps.workspaceId, taskId);
    const verdicts: ScenarioReport["verdicts"] = [];
    for (const grader of deps.graders) {
      const result = await grader.grade({ scenario, transcript });
      if (result.judge !== undefined) {
        judges.add(result.judge.modelId);
      }
      verdicts.push({ grader: grader.name, tier: grader.tier, passed: result.passed, score: result.score, detail: result.detail });
      await appendEvents(deps.sql, [evalVerdictEvent({ workspaceId: deps.workspaceId, taskId, grader: grader.name, verdict: result, scenarioId: scenario.id })], { batchSize });
    }
    const costUsd = costOf(transcript);
    reports.push({
      scenarioId: scenario.id,
      passed: verdicts.every((entry) => entry.passed),
      verdicts,
      costUsd,
      latencyMs: latencyOf(transcript, startedAt),
    });
    log.info({ scenarioId: scenario.id, taskId, passed: verdicts.every((entry) => entry.passed), costUsd }, "harness: scenario graded");
  }

  const passedCount = reports.filter((report) => report.passed).length;
  const totalCostUsd = reports.reduce((sum, report) => sum + report.costUsd, 0);
  return {
    workflow: deps.workflowName,
    scenarios: reports,
    accuracy: reports.length === 0 ? null : passedCount / reports.length,
    totalCostUsd,
    costPerScenarioUsd: reports.length === 0 ? 0 : totalCostUsd / reports.length,
    judgeDisclosure: [...judges].sort(),
  };
}

export interface HarnessEvaluation {
  ok: boolean;
  failures: string[];
}

/** The CI gate: config thresholds (settings.quality), never inline numbers. */
export function evaluateHarness(report: HarnessReport, deps: { minAccuracy: number; maxCostPerScenarioUsd: number }): HarnessEvaluation {
  const failures: string[] = [];
  if (report.accuracy === null) {
    failures.push("harness ran zero scenarios — a gate with no data is not a pass");
  } else if (report.accuracy < deps.minAccuracy) {
    failures.push(`accuracy ${report.accuracy.toFixed(USD_REPORT_DECIMALS)} below the configured minimum ${String(deps.minAccuracy)}`);
  }
  if (report.costPerScenarioUsd > deps.maxCostPerScenarioUsd) {
    failures.push(`cost per scenario $${report.costPerScenarioUsd.toFixed(USD_REPORT_DECIMALS)} above the configured maximum $${String(deps.maxCostPerScenarioUsd)}`);
  }
  return { ok: failures.length === 0, failures };
}

/** Keyset-paged full transcript of one task — replay, not a naive single query. */
async function replayTranscript(sql: Sql, settings: Settings, workspaceId: string, taskId: string): Promise<AuditEventRecord[]> {
  const events: AuditEventRecord[] = [];
  let afterSeq: number | undefined;
  for (;;) {
    const page = await readEvents(sql, { workspaceId, taskId, limit: settings.audit.replayPageSize, afterSeq });
    events.push(...page.events);
    if (page.nextSeq === null) {
      return events;
    }
    afterSeq = page.nextSeq;
  }
}

/** model.call USD total for a transcript — grading input from the log (invariant: never self-reported). */
export function costOf(transcript: readonly AuditEventRecord[]): number {
  return asTypedEvents(transcript).reduce((sum, event) => (event.type === "model.call" ? sum + event.payload.usdCost : sum), 0);
}

/** intake → last observed event, from log timestamps; falls back to wall clock when the log has one event. */
function latencyOf(transcript: readonly AuditEventRecord[], startedAt: number): number {
  const first = transcript[0];
  const last = transcript.at(-1);
  // A single-event transcript has no duration to measure — wall clock since start.
  if (first === undefined || last === undefined || last === first) {
    return Date.now() - startedAt;
  }
  return Math.max(0, Date.parse(last.occurredAt) - Date.parse(first.occurredAt));
}
