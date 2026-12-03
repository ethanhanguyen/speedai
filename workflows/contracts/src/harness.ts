// The contracts harness CLI (M5b). The machinery lives in testkit.ts — this file
// is the command surface: the 60-contract harness run and the baseline trap
// evidence.
//
// Usage:
//   pnpm harness:contracts          run the 60 scenarios under the pack's deterministic rules
//   pnpm harness:contracts -- --baseline   the naive skip-the-gate agent vs the planted traps
//
// Exit code 1 on a gate failure (accuracy OR cost) — that is the CI signal.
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
  const baseline = process.argv.slice(2).includes("--baseline");

  if (baseline) {
    // Acceptance evidence: the naive skip-the-gate agent must FAIL the planted
    // traps (including Protection — it routes without the approval gate) while
    // the real pack passes them (traps.test.ts asserts the same in CI).
    const report = await runFullHarness({ workflow: "contracts-baseline" });
    printReport(report);
    const failed = report.scenarios.filter((scenario) => !scenario.passed).map((scenario) => scenario.scenarioId);
    const traps = failed.filter((id) => id.includes("fatal") || id.includes("material") || id.includes("minor") || id.includes("missing-"));
    console.log(`\nbaseline: ${String(failed.length)}/${String(report.scenarios.length)} scenarios failed, of which ${String(traps.length)} are planted traps`);
    console.log("baseline: the traps trap — a naive skip-the-gate agent fails them while the real pack passes (pnpm harness:contracts)");
    return;
  }

  const report = await runFullHarness();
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
