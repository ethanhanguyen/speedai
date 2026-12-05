// The sensitivity analysis makes the rubric falsifiable in structure: every
// verdict flip must be attributable to named answers, and the structural facts
// (the double-weighted dimensions) must hold. Also pins docs/rubric-sensitivity.md
// to the code — the published flip-map is a build artifact, not prose.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { runSensitivity } from "./sensitivity.ts";
import { buildSensitivityDoc } from "./docgen.ts";
import { RUBRIC_VERSION } from "./taxonomy.ts";

const report = runSensitivity();

describe("runSensitivity", () => {
  it("enumerates the full verdict-relevant space", () => {
    expect(report.rubricVersion).toBe(RUBRIC_VERSION);
    expect(report.triage.combos).toBe(54); // 3 rules × 3 authority × 2 consequence × 3 hours-bands
    expect(report.workflow.combos).toBe(864); // 3 × 4 × 3 × 3 × 4 steps × 2 system
  });

  it("every recorded flip names a field, a from, and a to", () => {
    for (const flip of [...report.triage.flips, ...report.workflow.flips]) {
      expect(flip.field.length).toBeGreaterThan(0);
      expect(flip.from).not.toBe(flip.to);
      expect(flip.flippedCombos).toBeGreaterThan(0);
      expect(flip.flippedCombos).toBeLessThanOrEqual(flip.baseCombos);
      let counted = 0;
      for (const transition of flip.transitions) {
        expect(transition.from).not.toBe(transition.to);
        counted += transition.count;
      }
      expect(counted).toBe(flip.flippedCombos);
    }
  });

  it("reversibility never reaches automate-pilot — the stated double weight, proven", () => {
    for (const flip of report.workflow.flips.filter((f) => f.field === "reversibility")) {
      for (const transition of flip.transitions) {
        // Dropping reversibility TO never can never land on automate-pilot…
        if (flip.to === "never") {
          expect(transition.to).not.toBe("automate-pilot");
        }
        // …and a base with reversibility=never can never start there.
        if (flip.from === "never") {
          expect(transition.from).not.toBe("automate-pilot");
        }
      }
    }
    const intoNever = report.workflow.flips.filter((f) => f.field === "reversibility" && f.to === "never");
    expect(intoNever.length).toBeGreaterThan(0);
  });

  it("states the structural facts a reader needs", () => {
    expect(report.notes.some((note) => note.includes("double weight"))).toBe(true);
    expect(report.notes.some((note) => note.includes("excluded"))).toBe(true);
  });
});

describe("rubric-sensitivity doc", () => {
  it("matches the generated artifact (drift test — regenerate with pnpm gen:rubric-docs)", () => {
    const onDisk = readFileSync(new URL("../../../docs/rubric-sensitivity.md", import.meta.url), "utf8");
    expect(onDisk).toBe(buildSensitivityDoc(report));
  });
});
