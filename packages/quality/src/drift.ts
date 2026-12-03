// Drift monitor (M3): accuracy and cost trendlines per workflow, computed from
// the audit log — eval.verdict pass rates and model.call spend. Movement beyond
// the configured thresholds raises alert.raised (consumed by the console quality
// card and delivered to the owner through the approval delivery channels), and
// the same-kind cooldown comes from the log itself: the log is the only alert
// state, so a restart can double-send but can never silently lose an alert.
import { appendEvents, readEvents, type AuditEventInput, type AuditEventRecord } from "@speedai/audit";
import { parseDurationMs, type Logger, type Settings } from "@speedai/config";
import type { Sql } from "postgres";
import { asTypedEvents } from "./graders.ts";
import { USD_REPORT_DECIMALS } from "./harness.ts";

// Presentation constants for alert messages — formatting, not domain thresholds.
const PERCENT_SCALE = 100;
const PERCENT_DECIMALS = 1;
const PREVIOUS_WINDOW = 2;

/** Alert kinds the monitor raises — exported constants, not inline literals (invariant 3 spirit). */
export const DRIFT_ACCURACY_ALERT_KIND = "drift.accuracy";
export const DRIFT_COST_ALERT_KIND = "drift.cost";

export interface DriftMonitorDeps {
  settings: Settings;
  sql: Sql;
  log: Logger;
  workspaceId: string;
  /** Owner-facing delivery (packages/approval) — the wired alert.raised consumer. */
  notify?: ((alert: { kind: string; severity: "info" | "warning" | "critical"; message: string }) => Promise<{ channels: string[] }>) | undefined;
}

export interface DriftPassResult {
  alerts: number;
  suppressed: number;
  evaluations: {
    workflow: string;
    currentAccuracy: number | null;
    previousAccuracy: number | null;
    currentCostPerTaskUsd: number | null;
    previousCostPerTaskUsd: number | null;
    verdicts: number;
  }[];
  truncated: boolean;
}

interface WindowStats {
  verdicts: number;
  passed: number;
  costUsd: number;
  tasksWithCost: Set<string>;
}

function emptyStats(): WindowStats {
  return { verdicts: 0, passed: 0, costUsd: 0, tasksWithCost: new Set() };
}

/**
 * One drift pass: compare the current window against the previous one per
 * workflow and raise alerts on movement beyond the configured thresholds. With
 * no baseline (empty previous window) there is nothing to drift FROM — logged,
 * never alerted on noise.
 */
export async function runDriftPass(deps: DriftMonitorDeps): Promise<DriftPassResult> {
  const windowMs = parseDurationMs(deps.settings.quality.driftWindow);
  const now = Date.now();
  const currentStart = new Date(now - windowMs).toISOString();
  const previousStart = new Date(now - PREVIOUS_WINDOW * windowMs).toISOString();

  const { events, truncated } = await scan(deps, previousStart);

  // taskId → workflow from task.intake (M3: intake carries the workflow name).
  const workflowByTask = new Map<string, string>();
  for (const event of asTypedEvents(events)) {
    if (event.type === "task.intake" && event.payload.workflow !== undefined && event.payload.workflow !== null && event.taskId !== null) {
      workflowByTask.set(event.taskId, event.payload.workflow);
    }
  }

  const current = new Map<string, WindowStats>();
  const previous = new Map<string, WindowStats>();
  for (const event of asTypedEvents(events)) {
    const workflow = event.taskId === null ? undefined : workflowByTask.get(event.taskId);
    if (workflow === undefined) {
      continue;
    }
    const inCurrent = event.occurredAt >= currentStart;
    const stats = (inCurrent ? current : previous).get(workflow) ?? emptyStats();
    if (event.type === "eval.verdict") {
      stats.verdicts += 1;
      if (event.payload.passed) {
        stats.passed += 1;
      }
    } else if (event.type === "model.call") {
      // model.call cost lands in whichever window its timestamp falls in — the
      // stats object was already selected by window.
      stats.costUsd += event.payload.usdCost;
      if (event.taskId !== null) {
        stats.tasksWithCost.add(event.taskId);
      }
    }
    (inCurrent ? current : previous).set(workflow, stats);
  }

  const cooldownMs = parseDurationMs(deps.settings.quality.alertCooldown);
  const recentAlerts = await alertKindsInCooldown(deps, cooldownMs);

  const evaluations: DriftPassResult["evaluations"] = [];
  let alerts = 0;
  let suppressed = 0;
  const workflows = new Set([...current.keys(), ...previous.keys()]);
  for (const workflow of [...workflows].sort()) {
    const nowStats = current.get(workflow) ?? emptyStats();
    const beforeStats = previous.get(workflow) ?? emptyStats();
    const currentAccuracy = nowStats.verdicts > 0 ? nowStats.passed / nowStats.verdicts : null;
    const previousAccuracy = beforeStats.verdicts > 0 ? beforeStats.passed / beforeStats.verdicts : null;
    const currentCost = nowStats.tasksWithCost.size > 0 ? nowStats.costUsd / nowStats.tasksWithCost.size : null;
    const previousCost = beforeStats.tasksWithCost.size > 0 ? beforeStats.costUsd / beforeStats.tasksWithCost.size : null;
    evaluations.push({ workflow, currentAccuracy, previousAccuracy, currentCostPerTaskUsd: currentCost, previousCostPerTaskUsd: previousCost, verdicts: nowStats.verdicts });

    if (nowStats.verdicts < deps.settings.quality.minVerdictsForDrift) {
      deps.log.info({ workflow, verdicts: nowStats.verdicts, min: deps.settings.quality.minVerdictsForDrift }, "drift: too few verdicts this window — accuracy movement not judged (cost trendlines still are)");
    } else if (previousAccuracy !== null && currentAccuracy !== null && previousAccuracy - currentAccuracy >= deps.settings.quality.accuracyDropThreshold) {
      const raised = await raise(deps, {
        kind: DRIFT_ACCURACY_ALERT_KIND,
        severity: "warning",
        message: `accuracy for workflow "${workflow}" dropped from ${(previousAccuracy * PERCENT_SCALE).toFixed(PERCENT_DECIMALS)}% to ${(currentAccuracy * PERCENT_SCALE).toFixed(PERCENT_DECIMALS)}% over the last ${deps.settings.quality.driftWindow}`,
        scope: workflow,
        recentAlerts,
      });
      if (raised) {
        alerts += 1;
      } else {
        suppressed += 1;
      }
    }
    if (previousCost !== null && currentCost !== null && previousCost > 0 && currentCost >= previousCost * (1 + deps.settings.quality.costIncreaseThreshold)) {
      const raised = await raise(deps, {
        kind: DRIFT_COST_ALERT_KIND,
        severity: "warning",
        message: `cost per task for workflow "${workflow}" rose from $${previousCost.toFixed(USD_REPORT_DECIMALS)} to $${currentCost.toFixed(USD_REPORT_DECIMALS)} over the last ${deps.settings.quality.driftWindow}`,
        scope: workflow,
        recentAlerts,
      });
      if (raised) {
        alerts += 1;
      } else {
        suppressed += 1;
      }
    }
  }

  if (truncated) {
    deps.log.warn({ scanned: events.length }, "drift: scan cap reached before the comparison windows were fully read — trendlines are partial this pass");
  }
  deps.log.info({ alerts, suppressed, workflows: workflows.size }, "drift pass complete");
  return { alerts, suppressed, evaluations, truncated };
}

async function raise(deps: DriftMonitorDeps, alert: { kind: string; severity: "info" | "warning" | "critical"; message: string; scope: string; recentAlerts: Set<string> }): Promise<boolean> {
  if (alert.recentAlerts.has(cooldownKey(alert.kind, alert.scope))) {
    deps.log.info({ kind: alert.kind, scope: alert.scope, message: alert.message }, "drift: alert suppressed by the configured cooldown — visible here, not re-sent");
    return false;
  }
  const event: AuditEventInput = {
    type: "alert.raised",
    workspaceId: deps.workspaceId,
    payload: {
      kind: alert.kind,
      severity: alert.severity,
      message: alert.message,
      ...(alert.scope !== undefined ? { scope: alert.scope } : {}),
    },
  };
  await appendEvents(deps.sql, [event], { batchSize: deps.settings.audit.insertBatchSize });
  if (deps.notify !== undefined) {
    const delivery = await deps.notify({ kind: alert.kind, severity: alert.severity, message: alert.message });
    deps.log.info({ kind: alert.kind, delivered: delivery.channels }, "drift alert delivered to owner channels");
  } else {
    deps.log.warn({ kind: alert.kind }, "drift alert raised with no owner delivery wired — the console quality card still shows it");
  }
  return true;
}

/** Cooldown identity: one alert kind per scope — a noisy workflow cannot silence another's alerts. */
function cooldownKey(kind: string, scope: string): string {
  return `${kind}:${scope}`;
}

/** Same-kind alerts within the cooldown window, from the log — no parallel alert state. */
async function alertKindsInCooldown(deps: DriftMonitorDeps, cooldownMs: number): Promise<Set<string>> {
  const since = new Date(Date.now() - cooldownMs).toISOString();
  const kinds = new Set<string>();
  let afterSeq: number | undefined;
  for (;;) {
    const page = await readEvents(deps.sql, {
      workspaceId: deps.workspaceId,
      types: ["alert.raised"],
      limit: deps.settings.audit.replayPageSize,
      afterSeq,
    });
    for (const event of asTypedEvents(page.events)) {
      if (event.type === "alert.raised" && event.occurredAt >= since) {
        kinds.add(cooldownKey(event.payload.kind, event.payload.scope ?? ""));
      }
    }
    if (page.nextSeq === null) {
      return kinds;
    }
    afterSeq = page.nextSeq;
  }
}

async function scan(deps: DriftMonitorDeps, since: string): Promise<{ events: AuditEventRecord[]; truncated: boolean }> {
  const events: AuditEventRecord[] = [];
  let afterSeq: number | undefined;
  for (;;) {
    const page = await readEvents(deps.sql, {
      workspaceId: deps.workspaceId,
      types: ["task.intake", "eval.verdict", "model.call"],
      limit: deps.settings.audit.replayPageSize,
      afterSeq,
    });
    for (const event of page.events) {
      if (event.occurredAt >= since) {
        events.push(event);
      }
    }
    if (events.length >= deps.settings.quality.maxScanEvents) {
      return { events: events.slice(0, deps.settings.quality.maxScanEvents), truncated: true };
    }
    if (page.nextSeq === null) {
      return { events, truncated: false };
    }
    afterSeq = page.nextSeq;
  }
}
