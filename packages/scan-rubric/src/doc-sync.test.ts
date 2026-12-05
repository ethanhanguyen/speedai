// docs/scan-rubric.md is a build artifact of this package — this test is the
// drift gate: if the code changed and the doc was not regenerated, this fails
// with the fix named in the message. The code is the source of truth.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildRubricDocBlocks } from "./docgen.ts";

const blocks = buildRubricDocBlocks();

describe("scan-rubric doc sync", () => {
  const doc = readFileSync(new URL("../../../docs/scan-rubric.md", import.meta.url), "utf8");

  const block = (name: string, generated: string): void => {
    it(`generated section "${name}" matches the code`, () => {
      const begin = `<!-- BEGIN:generated:${name} -->`;
      const end = `<!-- END:generated:${name} -->`;
      const start = doc.indexOf(begin);
      const stop = doc.indexOf(end);
      expect(start, `marker pair "${name}" missing from docs/scan-rubric.md`).toBeGreaterThan(-1);
      expect(stop).toBeGreaterThan(start);
      const onDisk = doc.slice(start + begin.length, stop).trim();
      expect(onDisk).toBe(generated.trim());
    });
  };

  block("version", blocks.version);
  block("stage1-questions", blocks.stage1Questions);
  block("triage-scoring", blocks.triageScoring);
  block("stage2-questions", blocks.stage2Questions);
  block("defensibility", blocks.defensibility);
  block("taxonomy", blocks.taxonomy);

  it("states the correct drift rule — the doc is the artifact, the code is the truth", () => {
    expect(doc).toContain("the page is stale");
    expect(doc).not.toContain("the code is wrong");
  });
});
