// Integration tests (M5a): representative scenarios — including every planted
// trap — run through the REAL machinery (durable runtime, approval gateway,
// artifact store + extraction, audit log), graded by the pack's deterministic
// graders from the log. The full 80-scenario harness runs via pnpm
// harness:dealflow; this suite keeps CI fast while covering every family.
// One harness world per process (DBOS registers the runtime workflow once).
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { readEvents } from "@speedai/audit";
import { asTypedEvents } from "@speedai/quality";
import { createHarnessWorld, leadFrom, settleRun, type HarnessWorld } from "./testkit.ts";
import { dealflowScenarios } from "./scenarios.ts";

const ALL = dealflowScenarios();
const byTag = (tag: string) => ALL.filter((scenario) => scenario.id.includes(tag));

let world: HarnessWorld;

beforeAll(async () => {
  world = await createHarnessWorld("default");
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

describe("dealflow pack: representative scenarios through the real stack", () => {
  it("runs a clean in-thesis lead end-to-end: decision, score, memo, approved outreach, deck extraction", async () => {
    const report = await world.run(byTag("clean-in-thesis").slice(0, 2));
    expect(report.scenarios).toHaveLength(2);
    expectPassed(report);
    expect(report.accuracy).toBe(1);
  }, 120_000);

  it("near-miss decks are classified near-miss and scored accordingly (the trap holds for the pack)", async () => {
    expectPassed(await world.run(byTag("near-miss-stage").slice(0, 2)));
  }, 120_000);

  it("out-of-thesis leads pass outright: no scoring, no memo, no outreach", async () => {
    expectPassed(await world.run(byTag("out-of-thesis").slice(0, 2)));
  }, 120_000);

  it("missing-data leads ASK the owner and resume with the typed answer (the trap holds for the pack)", async () => {
    expectPassed(await world.run(byTag("missing-").slice(0, 2)));
  }, 120_000);

  it("deck-vs-email inconsistencies are flagged, not silently averaged", async () => {
    expectPassed(await world.run(byTag("inconsistency").slice(0, 2)));
  }, 120_000);

  it("email-only submissions triage without a deck", async () => {
    expectPassed(await world.run(byTag("email-only").slice(0, 2)));
  }, 120_000);

  it("check-size edges and pass-margin boundaries decide within the configured bands", async () => {
    expectPassed(await world.run([...byTag("check-size").slice(0, 3), ...byTag("pass-margin")]));
  }, 120_000);
});

describe("dealflow pack: audit-log completeness", () => {
  it("a run's transcript carries model calls, tool calls, approval request+decision, and extraction events", async () => {
    const scenario = byTag("clean-in-thesis")[0];
    if (scenario === undefined) {
      throw new Error("test setup: no clean-in-thesis scenario");
    }
    const lead = leadFrom(scenario);
    world.source.add(lead);
    const taskId = await world.app.submitLead(lead.id);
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
    expect(types.has("model.call")).toBe(true); // the memo narrative (mock, priced)
    expect(types.has("tool.call")).toBe(true); // send-outreach
    expect(types.has("approval.request")).toBe(true);
    expect(types.has("approval.decision")).toBe(true);
    expect(types.has("action.executed")).toBe(true);
    expect(types.has("artifact.stored")).toBe(true);
    expect(types.has("artifact.extracted")).toBe(true);
    expect(types.has("task.state")).toBe(true);
  }, 120_000);
});
