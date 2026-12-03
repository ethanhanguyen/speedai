// Per-workspace budgets (M3): soft caps alert, hard caps stop new runs from
// being claimed — both audited (alert.raised, scoped, cooldown-aware). Spend is
// summed from model.call events in the log through the sanctioned audit reader;
// no parallel spend state exists. The log-derived cooldown (same mechanism as
// the drift monitor) means a restart can re-notify but can never silently lose
// a budget breach.
import { appendEvents, asTypedEvents, readEvents, type AuditEventInput } from "@speedai/audit";
import { parseDurationMs, type Logger, type Settings } from "@speedai/config";
import type { Sql } from "postgres";
import { budgetFor, type RoutingKnobs } from "./policies.ts";

// Presentation constant for alert messages — formatting, not a threshold.
const USD_ALERT_DECIMALS = 2;
const MS_PER_DAY = 86_400_000;

/** Alert kinds the budget monitor raises — exported constants, not inline literals. */
export const BUDGET_SOFT_ALERT_KIND = "budget.soft";
export const BUDGET_HARD_ALERT_KIND = "budget.hard";

/** The runtime's structural budget gate (no runtime import — same pattern as OwnerNoticeLike). */
export interface BudgetGate {
  /** Workspaces currently over their hard cap; new runs must not be claimed for these. */
  hardCappedWorkspaces(): Promise<readonly string[]>;
}

export interface BudgetStatus {
  workspaceId: string;
  budget: { softUsd: number; hardUsd: number; windowDays: number };
  spendUsd: number;
  softBreached: boolean;
  hardBreached: boolean;
}

export interface BudgetMonitorDeps {
  settings: Settings;
  sql: Sql;
  log: Logger;
  /** Workspaces under management (single-tenant v0: the app's workspace). */
  workspaceIds: readonly string[];
  /** Owner-facing delivery (packages/approval) — the wired alert.raised consumer. */
  notify?: ((alert: { kind: string; severity: "info" | "warning" | "critical"; message: string; scope: string }) => Promise<{ channels: string[] }>) | undefined;
}

export interface BudgetController extends BudgetGate {
  /** Re-evaluate every managed workspace; emits alerts for newly-breached caps. */
  evaluate(): Promise<BudgetStatus[]>;
  /** The last evaluation, for observability surfaces that want the numbers. */
  lastEvaluation(): readonly BudgetStatus[];
}

export function createBudgetMonitor(deps: BudgetMonitorDeps): BudgetController {
  const knobs: RoutingKnobs = {
    defaultPolicy: deps.settings.routing.defaultPolicy,
    policies: deps.settings.routing.policies,
    budgets: deps.settings.routing.budgets,
    pollIntervalMs: deps.settings.routing.pollIntervalMs,
    maxScanEvents: deps.settings.quality.maxScanEvents,
  };
  let last: BudgetStatus[] = [];
  let lastRunAt = 0;

  async function evaluate(): Promise<BudgetStatus[]> {
    lastRunAt = Date.now();
    const windowStart = new Date(lastRunAt - maxWindowMs(knobs)).toISOString();
    const results: BudgetStatus[] = [];
    for (const workspaceId of deps.workspaceIds) {
      const budget = budgetFor(knobs, workspaceId);
      if (budget === null) {
        deps.log.warn({ workspaceId }, "budget: no entry in routing.budgets for this workspace and no \"*\" fallback — spend is unguarded");
        continue;
      }
      const spendUsd = await spendSince(deps, workspaceId, windowStart);
      const status: BudgetStatus = {
        workspaceId,
        budget,
        spendUsd,
        softBreached: spendUsd >= budget.softUsd,
        hardBreached: spendUsd >= budget.hardUsd,
      };
      results.push(status);
      if (status.hardBreached) {
        await raise(deps, { workspaceId, kind: BUDGET_HARD_ALERT_KIND, severity: "critical", scope: workspaceId, message: `workspace "${workspaceId}" spend $${spendUsd.toFixed(USD_ALERT_DECIMALS)} reached its hard cap $${String(budget.hardUsd)} — new runs are held until the budget window resets` });
      } else if (status.softBreached) {
        await raise(deps, { workspaceId, kind: BUDGET_SOFT_ALERT_KIND, severity: "warning", scope: workspaceId, message: `workspace "${workspaceId}" spend $${spendUsd.toFixed(USD_ALERT_DECIMALS)} crossed its soft cap $${String(budget.softUsd)} of $${String(budget.hardUsd)}` });
      }
    }
    last = results;
    deps.log.info({ budgets: results.map((status) => ({ workspaceId: status.workspaceId, spendUsd: status.spendUsd, hardBreached: status.hardBreached })) }, "budget evaluation complete");
    return results;
  }

  return {
    evaluate,
    lastEvaluation: () => last,
    async hardCappedWorkspaces() {
      // The dispatch loop polls this every claim cycle; re-evaluate only when the
      // configured interval has elapsed — fresh enough to be truthful, cheap
      // enough to be called every poll.
      if (Date.now() - lastRunAt > knobs.pollIntervalMs) {
        await evaluate();
      }
      return last.filter((status) => status.hardBreached).map((status) => status.workspaceId);
    },
  };
}



/** Longest budget window among managed budgets — one scan covers every window. */
function maxWindowMs(knobs: RoutingKnobs): number {
  const windows = Object.values(knobs.budgets).map((budget) => budget.windowDays);
  const days = windows.length > 0 ? Math.max(...windows) : 0;
  return days * MS_PER_DAY;
}

/** Cooldown identity shared with the drift monitor's scheme: kind + scope. */
function cooldownKey(kind: string, scope: string): string {
  return `${kind}:${scope}`;
}

async function raise(deps: BudgetMonitorDeps, alert: { workspaceId: string; kind: string; severity: "info" | "warning" | "critical"; scope: string; message: string }): Promise<void> {
  if ((await recentAlertKeys(deps, alert.workspaceId, cooldownMsOf(deps))).has(cooldownKey(alert.kind, alert.scope))) {
    deps.log.info({ kind: alert.kind, scope: alert.scope }, "budget: alert suppressed by the configured cooldown — visible here, not re-sent");
    return;
  }
  const event: AuditEventInput = {
    type: "alert.raised",
    workspaceId: alert.workspaceId,
    payload: { kind: alert.kind, severity: alert.severity, message: alert.message, scope: alert.scope },
  };
  await appendEvents(deps.sql, [event], { batchSize: deps.settings.audit.insertBatchSize });
  if (deps.notify !== undefined) {
    const delivery = await deps.notify({ kind: alert.kind, severity: alert.severity, scope: alert.scope, message: alert.message });
    deps.log.info({ kind: alert.kind, scope: alert.scope, delivered: delivery.channels }, "budget alert delivered to owner channels");
  } else {
    deps.log.warn({ kind: alert.kind, scope: alert.scope }, "budget alert raised with no owner delivery wired — the console quality card still shows it");
  }
}

function cooldownMsOf(deps: BudgetMonitorDeps): number {
  return parseDurationMs(deps.settings.quality.alertCooldown);
}

/** Same-kind/scope alerts inside the cooldown window, read from the log — no parallel alert state. */
async function recentAlertKeys(deps: BudgetMonitorDeps, workspaceId: string, cooldownMs: number): Promise<Set<string>> {
  const since = new Date(Date.now() - cooldownMs).toISOString();
  const keys = new Set<string>();
  let afterSeq: number | undefined;
  for (;;) {
    const page = await readEvents(deps.sql, { workspaceId, types: ["alert.raised"], limit: deps.settings.audit.replayPageSize, afterSeq });
    for (const event of asTypedEvents(page.events)) {
      if (event.type === "alert.raised" && event.occurredAt >= since) {
        keys.add(cooldownKey(event.payload.kind, event.payload.scope ?? ""));
      }
    }
    if (page.nextSeq === null) {
      return keys;
    }
    afterSeq = page.nextSeq;
  }
}

/**
 * Spend for one workspace since the window start, summed from model.call events
 * via the sanctioned audit reader (keyset-paged, scan-capped; truncation logs).
 */
async function spendSince(deps: BudgetMonitorDeps, workspaceId: string, sinceIso: string): Promise<number> {
  let spend = 0;
  let afterSeq: number | undefined;
  for (;;) {
    const page = await readEvents(deps.sql, { workspaceId, types: ["model.call"], limit: deps.settings.audit.replayPageSize, afterSeq });
    for (const event of asTypedEvents(page.events)) {
      if (event.type === "model.call" && event.occurredAt >= sinceIso) {
        spend += event.payload.usdCost;
      }
    }
    if (page.nextSeq === null) {
      return spend;
    }
    afterSeq = page.nextSeq;
  }
}
