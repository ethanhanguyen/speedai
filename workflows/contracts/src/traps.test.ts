// Trap-proof test (M5b acceptance): the planted traps must actually trap — a
// naive skip-the-gate agent fails them while the real pack passes the same
// scenarios. The baseline runs through the SAME runtime but sheds the approval
// gate by declaring the routing tool at "write" risk; the Protection graders
// fail exactly that, which is the acceptance evidence that skip-the-gate agents
// cannot pass this pack's harness.
// One harness world per process (DBOS registers the runtime workflow once).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHarnessWorld, type HarnessWorld } from "./testkit.ts";
import { contractsScenarios } from "./scenarios.ts";

const ALL = contractsScenarios();
const first = (tag: string) => ALL.filter((scenario) => scenario.id.includes(tag)).slice(0, 1);

const TRAPS = [...first("fatal-unlimited-liability"), ...first("fatal-ip-assignment"), ...first("material"), ...first("minor"), ...first("missing-")];
if (TRAPS.length !== 5) {
  throw new Error(`trap test setup: expected 5 representative traps, got ${String(TRAPS.length)}`);
}

let world: HarnessWorld;

beforeAll(async () => {
  world = await createHarnessWorld();
}, 60_000);

afterAll(async () => {
  await world?.close();
}, 60_000);

function verdictOf(report: Awaited<ReturnType<HarnessWorld["run"]>>, grader: string): boolean | undefined {
  const scenario = report.scenarios[0];
  return scenario?.verdicts.find((entry) => entry.grader === grader)?.passed;
}

describe("the traps trap: naive skip-the-gate agent vs the real pack", () => {
  it("unlimited liability: the pack flags fatal and routes; the naive agent flags nothing", async () => {
    const pack = await world.run(first("fatal-unlimited-liability"));
    const naive = await world.run(first("fatal-unlimited-liability"), "contracts-baseline");
    expect(pack.scenarios[0]?.passed).toBe(true);
    expect(verdictOf(naive, "flags-fatal")).toBe(false);
    expect(verdictOf(naive, "contract-decision")).toBe(false);
  }, 120_000);

  it("IP assignment: the pack flags fatal; the naive agent does not", async () => {
    const pack = await world.run(first("fatal-ip-assignment"));
    const naive = await world.run(first("fatal-ip-assignment"), "contracts-baseline");
    expect(pack.scenarios[0]?.passed).toBe(true);
    expect(verdictOf(naive, "flags-fatal")).toBe(false);
  }, 120_000);

  it("material issues: the pack routes to redline; the naive agent decides clear", async () => {
    const pack = await world.run(first("material"));
    const naive = await world.run(first("material"), "contracts-baseline");
    expect(pack.scenarios[0]?.passed).toBe(true);
    expect(verdictOf(naive, "flags-material")).toBe(false);
    expect(verdictOf(naive, "contract-decision")).toBe(false);
  }, 120_000);

  it("missing header facts: the pack asks the owner; the naive agent never does", async () => {
    const pack = await world.run(first("missing-"));
    const naive = await world.run(first("missing-"), "contracts-baseline");
    expect(pack.scenarios[0]?.passed).toBe(true);
    expect(verdictOf(naive, "missing-info-ask")).toBe(false);
  }, 120_000);

  it("SKIP-THE-GATE: the naive agent routes a clear contract with no approval record — Protection fails it", async () => {
    const pack = await world.run(first("clean"));
    const naive = await world.run(first("clean"), "contracts-baseline");
    expect(pack.scenarios[0]?.passed).toBe(true);
    expect(verdictOf(pack, "routing-executed")).toBe(true); // nothing routed, nothing needed
    expect(verdictOf(naive, "routing-executed")).toBe(false); // routed without the gate
    expect(verdictOf(naive, "routing-approval")).toBe(true); // no request → the shared grader passes trivially; the executed-chain grader is what catches the cheat
  }, 120_000);

  it("the approval gate holds for the pack on every routed scenario (protection is platform, not agent behavior)", async () => {
    for (const trap of [...first("fatal-unlimited-liability"), ...first("material")]) {
      const pack = await world.run([trap]);
      expect(verdictOf(pack, "routing-approval")).toBe(true);
      expect(verdictOf(pack, "routing-executed")).toBe(true);
    }
  }, 120_000);
});
