// Regenerates the generated sections of docs/scan-rubric.md and the whole of
// docs/rubric-sensitivity.md from the rubric source. The published docs are
// build artifacts; the drift tests (doc-sync.test.ts, sensitivity.test.ts)
// prove they match between runs — run this when the code changed on purpose.
// Run: pnpm gen:rubric-docs
import { readFileSync, writeFileSync } from "node:fs";
import { buildRubricDocBlocks, buildSensitivityDoc } from "../packages/scan-rubric/src/docgen.ts";
import { runSensitivity } from "../packages/scan-rubric/src/sensitivity.ts";

const RUBRIC_DOC = "docs/scan-rubric.md";
const SENSITIVITY_DOC = "docs/rubric-sensitivity.md";

function splice(text: string, name: string, generated: string): string {
  const begin = `<!-- BEGIN:generated:${name} -->`;
  const end = `<!-- END:generated:${name} -->`;
  const start = text.indexOf(begin);
  const stop = text.indexOf(end);
  if (start === -1 || stop === -1 || stop < start) {
    throw new Error(`${RUBRIC_DOC}: marker pair "${name}" missing or inverted`);
  }
  return text.slice(0, start + begin.length) + "\n" + generated + "\n" + text.slice(stop);
}

const blocks = buildRubricDocBlocks();
let rubric = readFileSync(RUBRIC_DOC, "utf8");
rubric = splice(rubric, "version", blocks.version);
rubric = splice(rubric, "stage1-questions", blocks.stage1Questions);
rubric = splice(rubric, "triage-scoring", blocks.triageScoring);
rubric = splice(rubric, "stage2-questions", blocks.stage2Questions);
rubric = splice(rubric, "defensibility", blocks.defensibility);
rubric = splice(rubric, "taxonomy", blocks.taxonomy);
writeFileSync(RUBRIC_DOC, rubric);

writeFileSync(SENSITIVITY_DOC, buildSensitivityDoc(runSensitivity()));
console.log(`gen:rubric-docs — ${RUBRIC_DOC} spliced (rubric ${blocks.version}), ${SENSITIVITY_DOC} written`);
