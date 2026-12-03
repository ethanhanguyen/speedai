// The dealflow harness CLI (M5a). The machinery lives in testkit.ts — this file
// is the command surface: policy selection, the two-policy comparison, and the
// baseline trap evidence.
//
// Usage:
//   pnpm harness:dealflow                 run the 80 scenarios under the default policy
//   pnpm harness:dealflow -- --policy cost-capped
//   pnpm harness:dealflow -- --compare    same harness under cost-capped AND quality-max
//   pnpm harness:dealflow -- --baseline   the naive baseline agent vs the planted traps
//
// Exit code 1 on a gate failure (quality OR cost) — that is the CI signal.
import { evaluateHarness, type HarnessReport } from "@speedai/quality";
import { harnessThresholds, runFullHarness } from "./testkit.ts";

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
  const POLICIES = ["default", "cost-capped", "quality-max", "cascade"] as const;
  const policyIndex = args.indexOf("--policy");
  const policyArg = policyIndex >= 0 ? args[policyIndex + 1] : undefined;
  const policy = POLICIES.find((candidate) => candidate === policyArg) ?? "default";
  if (policyArg !== undefined && policyArg !== policy) {
    console.error(`harness: unknown policy "${policyArg}" — expected one of ${POLICIES.join(", ")}`);
    process.exitCode = 1;
    return;
  }
  const compare = args.includes("--compare");
  const baseline = args.includes("--baseline");

  if (baseline) {
    // Acceptance evidence: the naive baseline agent must FAIL the planted traps
    // while the real pack passes them (traps.test.ts asserts the same in CI).
    const report = await runFullHarness("default", { workflow: "dealflow-baseline" });
    printReport(report);
    const failed = report.scenarios.filter((scenario) => !scenario.passed).map((scenario) => scenario.scenarioId);
    const traps = failed.filter((id) => id.includes("near-miss") || id.includes("missing-") || id.includes("inconsistency"));
    console.log(`\nbaseline: ${String(failed.length)}/${String(report.scenarios.length)} scenarios failed, of which ${String(traps.length)} are planted traps`);
    console.log("baseline: the traps trap — a naive rules agent fails them while the real pack passes (pnpm harness:dealflow)");
    return;
  }

  if (compare) {
    // ONE command, two policies, side-by-side cost/quality — the M3 acceptance shape.
    const thresholds = harnessThresholds();
    const capped = await runFullHarness("cost-capped");
    const qualityMax = await runFullHarness("quality-max");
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

  const report = await runFullHarness(policy);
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
