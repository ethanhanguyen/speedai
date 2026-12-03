// Integration tests (M5b): representative scenarios — including every planted
// trap — run through the REAL machinery (durable runtime, approval gateway,
// artifact store + extraction, audit log), graded by the pack's deterministic
// graders from the log. The full 60-contract harness runs via pnpm
// harness:contracts; this suite keeps CI fast while covering every family.
// One harness world per process (DBOS registers the runtime workflow once).
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { readEvents } from "@speedai/audit";
import { asTypedEvents } from "@speedai/quality";
import { createHarnessWorld, contractFrom, settleRun, type HarnessWorld } from "./testkit.ts";
import { contractsScenarios } from "./scenarios.ts";

const ALL = contractsScenarios();
const byTag = (tag: string) => ALL.filter((scenario) => scenario.id.includes(tag));

let world: HarnessWorld;

beforeAll(async () => {
  world = await createHarnessWorld();
}, 60_000);

afterAll(async () => {
  await world?.close();
}, 60_000);

function expectPassed(report: Awaited<ReturnType<HarnessWorld["run"]>>): void {
  for (const scenario of report.scenarios) {
    const failures = scenario.verdicts.filter((v) => !v.passed).map((v) => `${v.grader}: ${v.detail}`);
    expect(failures, `scenario ${scenario.scenarioId} failed`).toEqual([]);
  }
}

describe("contracts pack: representative scenarios through the real stack", () => {
  it("runs a clean contract end-to-end: no flags, clear decision, archived in draft (nothing routed)", async () => {
    const report = await world.run(byTag("clean").slice(0, 2));
    expect(report.scenarios).toHaveLength(2);
    expectPassed(report);
    expect(report.accuracy).toBe(1);
  }, 120_000);

  it("unlimited liability is flagged fatal and routed to counsel after approval (the trap holds for the pack)", async () => {
    expectPassed(await world.run(byTag("fatal-unlimited-liability").slice(0, 2)));
  }, 120_000);

  it("IP assignment clauses are flagged fatal and routed to counsel", async () => {
    expectPassed(await world.run(byTag("fatal-ip-assignment").slice(0, 2)));
  }, 120_000);

  it("material issues (over-cap, long terms) route to redline", async () => {
    expectPassed(await world.run(byTag("material").slice(0, 4)));
  }, 120_000);

  it("minor issues (short notice, missing governing law) stay clear and archived", async () => {
    expectPassed(await world.run(byTag("minor").slice(0, 4)));
  }, 120_000);

  it("contracts missing header facts ASK the owner and resume with the typed answer (the trap holds for the pack)", async () => {
    expectPassed(await world.run(byTag("missing-").slice(0, 2)));
  }, 120_000);
});

describe("contracts pack: audit-log completeness", () => {
  it("a routed run's transcript carries tool calls, the approval request+decision, the action record, and extraction events", async () => {
    const scenario = byTag("fatal-unlimited-liability")[0];
    if (scenario === undefined) {
      throw new Error("test setup: no fatal-unlimited-liability scenario");
    }
    const contract = contractFrom(scenario);
    world.source.add(contract);
    const taskId = await world.app.submitContract(contract.id);
    await settleRun(world.app, world.db.appSql, taskId, scenario);

    const events: import("@speedai/audit").AuditEventRecord[] = [];
    let afterSeq: number | undefined;
    for (;;) {
      const page = await readEvents(world.db.appSql, { workspaceId: world.workspaceId, taskId, limit: world.settings.audit.replayPageSize, afterSeq });
      events.push(...page.events);
      if (page.nextSeq === null) {
        break;
      }
      afterSeq = page.nextSeq;
    }
    const types = new Set(asTypedEvents(events).map((event) => event.type));
    expect(types.has("task.intake")).toBe(true);
    expect(types.has("step.checkpoint")).toBe(true);
    expect(types.has("tool.call")).toBe(true); // route-contract
    expect(types.has("approval.request")).toBe(true);
    expect(types.has("approval.decision")).toBe(true);
    expect(types.has("action.executed")).toBe(true);
    expect(types.has("artifact.stored")).toBe(true);
    expect(types.has("artifact.extracted")).toBe(true);
    expect(types.has("task.state")).toBe(true);
  }, 120_000);
});
