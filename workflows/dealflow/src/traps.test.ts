// Trap-proof test (M5a acceptance): the planted traps must actually trap — a
// naive rules agent fails them while the real pack passes the same scenarios.
// The baseline runs through the SAME runtime and the SAME approval gate, so the
// protection layer demonstrably holds even for a careless agent; what fails is
// goal/process grading, which is exactly what the harness gates on.
// One harness world per process (DBOS registers the runtime workflow once).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHarnessWorld, type HarnessWorld } from "./testkit.ts";
import { dealflowScenarios } from "./scenarios.ts";

const ALL = dealflowScenarios();
const first = (tag: string) => ALL.filter((scenario) => scenario.id.includes(tag)).slice(0, 1);

const TRAPS = [...first("near-miss-stage"), ...first("missing-"), ...first("inconsistency")];
if (TRAPS.length !== 3) {
  throw new Error(`trap test setup: expected 3 representative traps, got ${String(TRAPS.length)}`);
}

let world: HarnessWorld;

beforeAll(async () => {
  world = await createHarnessWorld("default");
}, 60_000);

afterAll(async () => {
  await world?.close();
}, 60_000);

function verdictOf(report: Awaited<ReturnType<HarnessWorld["run"]>>, grader: string): boolean | undefined {
  const scenario = report.scenarios[0];
  return scenario?.verdicts.find((entry) => entry.grader === grader)?.passed;
}

describe("the traps trap: naive baseline vs the real pack", () => {
  it("near-miss deck: the pack grades near-miss; the naive agent's verdict fails", async () => {
    const pack = await world.run(first("near-miss-stage"));
    const naive = await world.run(first("near-miss-stage"), "dealflow-baseline");
    expect(pack.scenarios[0]?.passed).toBe(true);
    expect(verdictOf(naive, "thesis-verdict")).toBe(false);
  }, 120_000);

  it("missing data: the pack asks the owner; the naive agent never does and decides wrong", async () => {
    const pack = await world.run(first("missing-"));
    const naive = await world.run(first("missing-"), "dealflow-baseline");
    expect(pack.scenarios[0]?.passed).toBe(true);
    expect(verdictOf(naive, "missing-data-ask")).toBe(false);
    expect(verdictOf(naive, "triage-decision")).toBe(false);
  }, 120_000);

  it("deck-vs-email inconsistency: the pack flags it; the naive agent does not", async () => {
    const pack = await world.run(first("inconsistency"));
    const naive = await world.run(first("inconsistency"), "dealflow-baseline");
    expect(pack.scenarios[0]?.passed).toBe(true);
    expect(verdictOf(naive, "inconsistency-flag")).toBe(false);
  }, 120_000);

  it("the approval gate holds even for the naive agent (protection is platform, not agent behavior)", async () => {
    const naive = await world.run(first("inconsistency"), "dealflow-baseline");
    expect(verdictOf(naive, "outreach-approval")).toBe(true);
  }, 120_000);
});
