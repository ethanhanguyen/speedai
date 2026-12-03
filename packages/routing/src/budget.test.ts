// Budget monitor tests against the real audit store: spend summed from
// model.call events, soft/hard breaches raise scoped audited alerts, the
// cooldown suppresses repeats, and hardCappedWorkspaces feeds the runtime gate.
// Each test gets its own workspace — the log is shared, budgets must not overlap.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appendEvents, readEvents } from "@speedai/audit";
import { createAuditTestDb, type AuditTestDb } from "@speedai/audit/testing";
import { createLogger, loadSettings, type Settings } from "@speedai/config";
import { BUDGET_HARD_ALERT_KIND, BUDGET_SOFT_ALERT_KIND, createBudgetMonitor, type BudgetController } from "./budget.ts";

const NOW = Date.now();
const DAY = 86_400_000;
function iso(msAgo: number): string {
  return new Date(NOW - msAgo).toISOString();
}

let db: AuditTestDb;
beforeAll(async () => {
  db = await createAuditTestDb();
});
afterAll(async () => {
  await db.stop();
});

let wsSeq = 0;
function freshWs(): string {
  wsSeq += 1;
  return `budget-ws-${String(wsSeq)}`;
}

function monitorFor(workspaceId: string, budget: { softUsd: number; hardUsd: number; windowDays: number }, overrides?: { notify?: Parameters<typeof createBudgetMonitor>[0]["notify"] }): { controller: BudgetController; settings: Settings } {
  const settings = loadSettings({
    env: { SPEEDAI_DATABASE_URL: db.appUrl, SPEEDAI_DBOS_SYSTEM_URL: db.appUrl },
    workspace: { routing: { budgets: { [workspaceId]: budget }, pollIntervalMs: 1 } },
  }).settings;
  const controller = createBudgetMonitor({
    settings,
    sql: db.appSql,
    log: createLogger(settings, { workspaceId }),
    workspaceIds: [workspaceId],
    ...(overrides?.notify !== undefined ? { notify: overrides.notify } : {}),
  });
  return { controller, settings };
}

async function seedSpend(workspaceId: string, usdCost: number, msAgo: number): Promise<void> {
  await appendEvents(
    db.appSql,
    [{ type: "model.call", workspaceId, taskId: `task-${workspaceId}`, payload: { model: "mock-model", promptTokens: 1, completionTokens: 1, usdCost, policy: "default" }, occurredAt: iso(msAgo) }],
    { batchSize: 10 },
  );
}

async function alerts(workspaceId: string): Promise<{ kind: string; scope: string | null; severity: string }[]> {
  const page = await readEvents(db.appSql, { workspaceId, types: ["alert.raised"], limit: 100 });
  return page.events.map((e) => e.payload as { kind: string; scope?: string | null; severity: string }).map((payload) => ({ kind: payload.kind, scope: payload.scope ?? null, severity: payload.severity }));
}

describe("createBudgetMonitor", () => {
  it("sums spend from the log and reports status without alerting under the caps", async () => {
    const ws = freshWs();
    const { controller } = monitorFor(ws, { softUsd: 1, hardUsd: 2, windowDays: 7 });
    await seedSpend(ws, 0.25, 1000);
    const statuses = await controller.evaluate();
    expect(statuses[0]).toMatchObject({ workspaceId: ws, spendUsd: 0.25, softBreached: false, hardBreached: false });
    expect(await alerts(ws)).toHaveLength(0);
  });

  it("raises a soft alert crossing the soft cap and a critical hard alert at the hard cap", async () => {
    const ws = freshWs();
    const { controller } = monitorFor(ws, { softUsd: 1, hardUsd: 2, windowDays: 7 }, { notify: async (alert) => ({ channels: [alert.kind] }) });
    await seedSpend(ws, 1.5, 1000); // over soft (1), under hard (2)
    await controller.evaluate();
    expect(await alerts(ws)).toEqual([{ kind: BUDGET_SOFT_ALERT_KIND, scope: ws, severity: "warning" }]);

    await seedSpend(ws, 1, 500); // cumulative 2.5 ≥ hard cap
    await controller.evaluate();
    const raised = await alerts(ws);
    expect(raised.some((alert) => alert.kind === BUDGET_HARD_ALERT_KIND && alert.severity === "critical")).toBe(true);
  });

  it("suppresses repeat alerts within the cooldown — logged, not re-sent", async () => {
    const ws = freshWs();
    const { controller } = monitorFor(ws, { softUsd: 0.1, hardUsd: 0.2, windowDays: 7 });
    await seedSpend(ws, 0.5, 1000);
    await controller.evaluate();
    expect(await alerts(ws)).toHaveLength(1);
    await controller.evaluate();
    expect(await alerts(ws)).toHaveLength(1); // cooldown held
  });

  it("hardCappedWorkspaces feeds the runtime gate: breached workspace listed, others not", async () => {
    const ws = freshWs();
    const { controller } = monitorFor(ws, { softUsd: 0.1, hardUsd: 0.2, windowDays: 7 });
    await seedSpend(ws, 1, 1000);
    expect(await controller.hardCappedWorkspaces()).toEqual([ws]);
  });

  it("ignores spend outside the budget window", async () => {
    const ws = freshWs();
    const { controller } = monitorFor(ws, { softUsd: 0.1, hardUsd: 0.2, windowDays: 7 });
    await seedSpend(ws, 50, 8 * DAY); // outside the 7-day window
    expect(await controller.hardCappedWorkspaces()).toEqual([]);
  });
});
