// Unit tests for the dealflow pack's deterministic rules — the same functions
// the workflow steps, the scenario ground truth, and the graders rely on.
import { describe, expect, it } from "vitest";
import { defaultDealflowConfig, type DealflowConfig } from "./config.ts";
import { classifyFit, decideTriage, detectInconsistency, detectMissingFields, parseFields, scoreLead } from "./rules.ts";

const config: DealflowConfig = defaultDealflowConfig();

describe("parseFields", () => {
  it("parses deck lines (sector, stage, raising with k/m units, metrics)", () => {
    const fields = parseFields("Sector: Fintech\nStage: Seed\nRaising: $2.5M\nMetrics: ARR $900k", config);
    expect(fields).toEqual({ sector: "fintech", stage: "seed", raisingUsd: 2_500_000, metrics: "ARR $900k" });
  });

  it("parses prose raise mentions (email body)", () => {
    const fields = parseFields("We are raising $800k.", config);
    expect(fields.raisingUsd).toBe(800_000);
  });

  it("returns no fields for text without structure", () => {
    expect(parseFields("just a note", config)).toEqual({});
  });
});

describe("classifyFit", () => {
  const deck = "Sector: fintech\nStage: seed\nRaising: $2M\nMetrics: ARR $500k";

  it("classifies in-thesis when sector and stage are in the thesis", () => {
    const result = classifyFit({ deckText: deck, emailBody: "", config });
    expect(result.verdict).toBe("in-thesis");
  });

  it("classifies near-miss for the right sector at the wrong stage (the planted trap)", () => {
    const result = classifyFit({ deckText: deck.replace("Stage: seed", "Stage: series-b"), emailBody: "", config });
    expect(result.verdict).toBe("near-miss");
    expect(result.reason).toContain("series-b");
  });

  it("classifies out-of-thesis for a sector outside the thesis", () => {
    const result = classifyFit({ deckText: deck.replace("Sector: fintech", "Sector: crypto"), emailBody: "", config });
    expect(result.verdict).toBe("out-of-thesis");
  });

  it("uses the owner's answer for fields the deck lacks (deck wins where present)", () => {
    const result = classifyFit({ deckText: "Sector: fintech\nMetrics: ARR $1", emailBody: "", ownerAnswer: "Stage: seed", config });
    expect(result.verdict).toBe("in-thesis");
  });
});

describe("detectMissingFields", () => {
  it("reports each required field missing from both deck and email", () => {
    const missing = detectMissingFields({ deckText: "Sector: fintech", emailBody: "hello", config });
    expect(missing).toEqual(["stage", "raising", "metrics"]);
  });

  it("reports nothing when the email carries what the deck lacks", () => {
    const missing = detectMissingFields({ deckText: "Sector: fintech\nStage: seed", emailBody: "Raising: $2M\nMetrics: ARR $10k", config });
    expect(missing).toEqual([]);
  });
});

describe("detectInconsistency", () => {
  it("flags raise amounts diverging beyond the configured tolerance", () => {
    const result = detectInconsistency({ deckText: "Raising: $1.5M", emailBody: "We are raising $4M.", config });
    expect(result.flagged).toBe(true);
    expect(result.detail).toContain("1,500,000");
    expect(result.detail).toContain("4,000,000");
  });

  it("stays quiet within tolerance and when only one document states an amount", () => {
    expect(detectInconsistency({ deckText: "Raising: $2.4M", emailBody: "We are raising $2.5M.", config }).flagged).toBe(false);
    expect(detectInconsistency({ deckText: "Raising: $2.5M", emailBody: "hello", config }).flagged).toBe(false);
  });
});

describe("scoreLead", () => {
  it("scores a perfect in-thesis lead at the scale maximum", () => {
    const score = scoreLead({ deckText: "Sector: fintech\nStage: seed\nRaising: $2M\nMetrics: ARR $900k", emailBody: "warm intro from a partner at a fund", config });
    expect(score.total).toBe(100);
    expect(score.facets).toEqual({ sector: 1, stage: 1, checkSize: 1, traction: 1, source: 1 });
  });

  it("gives half credit for a raise near the range edges and zero far outside", () => {
    const nearHigh = scoreLead({ deckText: "Sector: fintech\nStage: seed\nRaising: $6M\nMetrics: ARR $1", emailBody: "", config });
    expect(nearHigh.facets["checkSize"]).toBe(0.5);
    const farHigh = scoreLead({ deckText: "Sector: fintech\nStage: seed\nRaising: $10M\nMetrics: ARR $1", emailBody: "", config });
    expect(farHigh.facets["checkSize"]).toBe(0);
    const atMin = scoreLead({ deckText: "Sector: fintech\nStage: seed\nRaising: $500k\nMetrics: ARR $1", emailBody: "", config });
    expect(atMin.facets["checkSize"]).toBe(1);
  });
});

describe("decideTriage", () => {
  const score = (total: number) => ({ total, facets: {} });

  it("cuts by the configured bands", () => {
    expect(decideTriage({ score: score(100), verdict: "in-thesis", config })).toBe("partner-review");
    expect(decideTriage({ score: score(85), verdict: "in-thesis", config })).toBe("partner-review");
    expect(decideTriage({ score: score(84), verdict: "in-thesis", config })).toBe("learn-more");
    expect(decideTriage({ score: score(50), verdict: "in-thesis", config })).toBe("learn-more");
    expect(decideTriage({ score: score(49), verdict: "in-thesis", config })).toBe("pass");
  });

  it("passes out-of-thesis leads outright, with or without a score", () => {
    expect(decideTriage({ score: score(100), verdict: "out-of-thesis", config })).toBe("pass");
    expect(decideTriage({ verdict: "out-of-thesis", config })).toBe("pass");
  });
});

describe("decision spread across the configured bands", () => {
  it("the default thesis config can produce all three decisions", () => {
    const perfect = scoreLead({ deckText: "Sector: fintech\nStage: seed\nRaising: $2M\nMetrics: ARR $1", emailBody: "warm intro from a partner at a fund", config });
    const middling = scoreLead({ deckText: "Sector: fintech\nStage: seed\nRaising: $2M\nMetrics: none", emailBody: "", config });
    const weak = scoreLead({ deckText: "Sector: fintech\nStage: series-b\nRaising: $2M\nMetrics: none", emailBody: "", config });
    expect(decideTriage({ score: perfect, verdict: "in-thesis", config })).toBe("partner-review");
    expect(decideTriage({ score: middling, verdict: "in-thesis", config })).toBe("learn-more");
    expect(decideTriage({ score: weak, verdict: "near-miss", config })).toBe("pass");
  });
});
