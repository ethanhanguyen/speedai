// Routing policy tests: the resolution matrix, cascade escalation semantics,
// and the priced-model startup gate. Pure functions — no database needed.
import { describe, expect, it } from "vitest";
import { loadSettings } from "@speedai/config";
import { assertPricedModels, budgetFor, resolveRouting, routingKnobs, type RoutingKnobs } from "./policies.ts";

function knobs() {
  const { settings } = loadSettings({
    env: { SPEEDAI_DATABASE_URL: "postgres://test", SPEEDAI_DBOS_SYSTEM_URL: "postgres://test" },
    workspace: {
      runtime: { pricing: { models: { cheap: { version: "v1", inputUsdPerMTok: 0.1, outputUsdPerMTok: 0.4 }, strong: { version: "v1", inputUsdPerMTok: 1, outputUsdPerMTok: 4 } } } },
      routing: {
        policies: {
          default: { modelId: "cheap" },
          "cost-capped": { modelId: "cheap" },
          "quality-max": { modelId: "strong" },
          cascade: { cheapModelId: "cheap", strongModelId: "strong", confidenceThreshold: 0.7 },
        },
        budgets: { ws1: { softUsd: 1, hardUsd: 2, windowDays: 7 }, "*": { softUsd: 5, hardUsd: 10, windowDays: 30 } },
      },
    },
  });
  return routingKnobs(settings);
}

describe("resolveRouting", () => {
  const knobsValue = knobs();

  it("resolves each single-model policy to its configured model", () => {
    expect(resolveRouting(knobsValue, { policy: "default" })).toEqual({ policy: "default", modelId: "cheap" });
    expect(resolveRouting(knobsValue, { policy: "cost-capped" })).toEqual({ policy: "cost-capped", modelId: "cheap" });
    expect(resolveRouting(knobsValue, { policy: "quality-max" })).toEqual({ policy: "quality-max", modelId: "strong" });
  });

  it("falls back to the configured default policy when none is given", () => {
    expect(resolveRouting(knobsValue, {}).policy).toBe("default");
  });

  it("cascade stays cheap without a confidence signal — the cost-first bias is deliberate", () => {
    expect(resolveRouting(knobsValue, { policy: "cascade" })).toEqual({ policy: "cascade", modelId: "cheap" });
  });

  it("cascade stays cheap at or above the confidence threshold and escalates below it", () => {
    expect(resolveRouting(knobsValue, { policy: "cascade", confidence: 0.7 }).modelId).toBe("cheap");
    expect(resolveRouting(knobsValue, { policy: "cascade", confidence: 0.69 }).modelId).toBe("strong");
  });
});

describe("budgetFor", () => {
  const knobsValue = knobs();

  it("prefers the workspace's own entry over the * fallback", () => {
    expect(budgetFor(knobsValue, "ws1")).toEqual({ softUsd: 1, hardUsd: 2, windowDays: 7 });
    expect(budgetFor(knobsValue, "other")).toEqual({ softUsd: 5, hardUsd: 10, windowDays: 30 });
  });

  it("returns null when neither the workspace nor the fallback is configured", () => {
    const unguarded: RoutingKnobs = { ...knobsValue, budgets: { ws1: { softUsd: 1, hardUsd: 2, windowDays: 7 } } };
    expect(budgetFor(unguarded, "other")).toBeNull();
  });
});

describe("assertPricedModels (startup gate)", () => {
  it("passes when every policy model is priced", () => {
    expect(() => assertPricedModels(loadSettings({
      env: { SPEEDAI_DATABASE_URL: "postgres://test", SPEEDAI_DBOS_SYSTEM_URL: "postgres://test" },
      workspace: {
        runtime: { pricing: { models: { cheap: { version: "v1", inputUsdPerMTok: 0.1, outputUsdPerMTok: 0.4 } } } },
        routing: { policies: { default: { modelId: "cheap" }, "cost-capped": { modelId: "cheap" }, "quality-max": { modelId: "cheap" }, cascade: { cheapModelId: "cheap", strongModelId: "cheap", confidenceThreshold: 0.5 } } },
      },
    }).settings)).not.toThrow();
  });

  it("fails loudly naming the unpriced policy and model", () => {
    const settings = loadSettings({
      env: { SPEEDAI_DATABASE_URL: "postgres://test", SPEEDAI_DBOS_SYSTEM_URL: "postgres://test" },
      workspace: {
        runtime: { pricing: { models: { cheap: { version: "v1", inputUsdPerMTok: 0.1, outputUsdPerMTok: 0.4 } } } },
        routing: { policies: { "quality-max": { modelId: "unpriced-strong" } } },
      },
    }).settings;
    expect(() => assertPricedModels(settings)).toThrow(/quality-max → "unpriced-strong"/);
  });
});
