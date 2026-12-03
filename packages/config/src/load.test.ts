import { describe, expect, it } from "vitest";
import { loadSettings } from "./load.ts";
import { OPTIONAL_SECRET_ENV, SECRET_ENV, WORKSPACE_OVERRIDES_ENV } from "./schema.ts";

const ENV = {
  [SECRET_ENV["db.url"]]: "postgres://localhost:5432/speedai_test",
  [SECRET_ENV["db.dbosSystemUrl"]]: "postgres://localhost:5432/speedai_dbos_system",
} as Record<string, string | undefined>;

describe("loadSettings precedence", () => {
  it("falls back to package defaults when no overrides are given", () => {
    const { settings, changes } = loadSettings({ env: ENV });
    expect(settings.log.level).toBe("info");
    expect(settings.audit.insertBatchSize).toBe(100);
    expect(settings.audit.replayPageSize).toBe(500);
    expect(settings.audit.exportChunkSize).toBe(1000);
    expect(settings.db.url).toBe(ENV[SECRET_ENV["db.url"]]);
    expect(settings.db.dbosSystemUrl).toBe(ENV[SECRET_ENV["db.dbosSystemUrl"]]);
    // Runtime section: every knob has a package default (invariant 3 — no magic
    // numbers downstream), including a mock model priced at zero.
    expect(settings.runtime.queue.pollIntervalMs).toBe(250);
    expect(settings.runtime.queue.perWorkspaceConcurrency).toBe(4);
    expect(settings.runtime.retry.maxAttempts).toBe(3);
    expect(settings.runtime.agent.modelId).toBe("mock-model");
    expect(settings.runtime.pricing.models["mock-model"]).toEqual({ version: "mock", inputUsdPerMTok: 0, outputUsdPerMTok: 0 });
    expect(settings.runtime.escalation.owners).toEqual([]);
    expect(changes).toEqual([]);
  });

  it("workspace override beats package default", () => {
    const { settings, changes } = loadSettings({
      env: ENV,
      workspace: { log: { level: "debug" } },
    });
    expect(settings.log.level).toBe("debug");
    expect(changes).toEqual([{ path: "log.level", layer: "workspace" }]);
  });

  it("workflow override beats workspace override", () => {
    const { settings, changes } = loadSettings({
      env: ENV,
      workspace: { log: { level: "debug" }, audit: { insertBatchSize: 10 }, runtime: { retry: { maxAttempts: 5 } } },
      workflow: { log: { level: "warn" }, runtime: { retry: { maxAttempts: 7 }, queue: { perWorkspaceConcurrency: 2 } } },
    });
    expect(settings.log.level).toBe("warn");
    expect(settings.audit.insertBatchSize).toBe(10);
    expect(settings.runtime.retry.maxAttempts).toBe(7);
    expect(settings.runtime.queue.perWorkspaceConcurrency).toBe(2);
    expect(changes).toEqual([
      { path: "log.level", layer: "workspace" },
      { path: "audit.insertBatchSize", layer: "workspace" },
      { path: "log.level", layer: "workflow" },
      { path: "runtime.retry.maxAttempts", layer: "workspace" },
      { path: "runtime.queue.perWorkspaceConcurrency", layer: "workflow" },
      { path: "runtime.retry.maxAttempts", layer: "workflow" },
    ]);
  });

  it("runtime overrides are two levels deep: one knob without re-declaring its group", () => {
    const { settings } = loadSettings({
      env: ENV,
      workspace: { runtime: { queue: { pollIntervalMs: 50 } } },
    });
    expect(settings.runtime.queue.pollIntervalMs).toBe(50);
    // Siblings of the overridden knob keep package defaults — no cross-contamination.
    expect(settings.runtime.queue.perWorkspaceConcurrency).toBe(4);
  });

  it("workflow config slices: per-workflow merge, workflow layer wins, changes recorded", () => {
    const { settings, changes } = loadSettings({
      env: ENV,
      workspace: { workflow: { "inbox-triage": { llmClassification: true, folder: "INBOX" } } },
      workflow: { workflow: { "inbox-triage": { llmClassification: false }, "inbox-digest": { hourUtc: 9 } } },
    });
    // Workflow layer wins per key; workspace keys it did not set survive.
    expect(settings.workflow["inbox-triage"]).toEqual({ llmClassification: false, folder: "INBOX" });
    expect(settings.workflow["inbox-digest"]).toEqual({ hourUtc: 9 });
    // Untouched workflows have no slice (the workflow's own schema fills defaults).
    expect(settings.workflow["other-workflow"]).toBeUndefined();
    expect(changes).toEqual([
      { path: "workflow.inbox-triage.llmClassification", layer: "workspace" },
      { path: "workflow.inbox-triage.folder", layer: "workspace" },
      { path: "workflow.inbox-triage.llmClassification", layer: "workflow" },
      { path: "workflow.inbox-digest.hourUtc", layer: "workflow" },
    ]);
  });

  it("secret comes only from env — a db section in any override is rejected", () => {
    const badWorkspace = { db: { url: "postgres://leak" } };
    expect(() => loadSettings({ env: ENV, workspace: badWorkspace as never })).toThrow(/may only come from env/);
    expect(() => loadSettings({ env: ENV, workflow: badWorkspace as never })).toThrow(/may only come from env/);
  });

  it("a missing required secret fails with the env var named", () => {
    expect(() => loadSettings({ env: {} })).toThrow(new RegExp(SECRET_ENV["db.url"]));
    expect(() => loadSettings({ env: { [SECRET_ENV["db.url"]]: "postgres://x" } })).toThrow(new RegExp(SECRET_ENV["db.dbosSystemUrl"]));
  });

  it("invalid override values fail with the layer named", () => {
    expect(() =>
      loadSettings({
        env: ENV,
        workspace: { log: { level: "loud" as never } },
      }),
    ).toThrow(/workspace override/);
  });

  it("unknown override keys are rejected, not silently ignored", () => {
    expect(() =>
      loadSettings({
        env: ENV,
        workspace: { routing: { policy: "cost-capped" } } as never,
      }),
    ).toThrow(/routing/);
  });
});

describe("console settings (M2b)", () => {
  it("falls back to white-label defaults: no product branding anywhere", () => {
    const { settings } = loadSettings({ env: ENV });
    expect(settings.console.workspaceId).toBe("inbox");
    expect(settings.console.refreshIntervalMs).toBe(5000);
    expect(settings.console.queuePageSize).toBe(50);
    expect(settings.console.theme.appName).toBe("Console");
    expect(settings.console.theme.primaryColor).toBe("#4f46e5");
    expect(settings.console.actor).toBe("owner");
  });

  it("the workspace theme override flows through the precedence chain", () => {
    const { settings, changes } = loadSettings({
      env: ENV,
      workspace: { console: { theme: { appName: "Acme Ops", primaryColor: "#0e7490" }, maxScanEvents: 100 } },
    });
    expect(settings.console.theme.appName).toBe("Acme Ops");
    expect(settings.console.theme.primaryColor).toBe("#0e7490");
    expect(settings.console.maxScanEvents).toBe(100);
    expect(changes).toEqual([
      { path: "console.maxScanEvents", layer: "workspace" },
      { path: "console.theme.appName", layer: "workspace" },
      { path: "console.theme.primaryColor", layer: "workspace" },
    ]);
  });

  it("an invalid theme color fails validation with the path named", () => {
    expect(() =>
      loadSettings({ env: ENV, workspace: { console: { theme: { appName: "X", primaryColor: "blue" } } } }),
    ).toThrow(/console\.theme\.primaryColor/);
  });
});

describe("workspace overrides via env (multi-process deployments)", () => {
  it("a JSON SPEEDAI_WORKSPACE_OVERRIDES value applies as the workspace layer", () => {
    const { settings, changes } = loadSettings({
      env: { ...ENV, [WORKSPACE_OVERRIDES_ENV]: JSON.stringify({ console: { refreshIntervalMs: 1000 } }) },
    });
    expect(settings.console.refreshIntervalMs).toBe(1000);
    expect(changes).toEqual([{ path: "console.refreshIntervalMs", layer: "workspace" }]);
  });

  it("an explicit scope.workspace beats the env pass-through (explicit wins)", () => {
    const { settings } = loadSettings({
      env: { ...ENV, [WORKSPACE_OVERRIDES_ENV]: JSON.stringify({ console: { refreshIntervalMs: 1000 } }) },
      workspace: { console: { refreshIntervalMs: 2000 } },
    });
    expect(settings.console.refreshIntervalMs).toBe(2000);
  });

  it("malformed JSON fails with an actionable error", () => {
    expect(() => loadSettings({ env: { ...ENV, [WORKSPACE_OVERRIDES_ENV]: "{not json" } })).toThrow(
      new RegExp(`${WORKSPACE_OVERRIDES_ENV} is set but is not valid JSON`),
    );
  });
});

describe("approval settings (M2a)", () => {
  it("falls back to package defaults: console channel, single owner tier, 24h SLA", () => {
    const { settings, changes } = loadSettings({ env: ENV });
    expect(settings.approval.pollIntervalMs).toBe(5_000);
    expect(settings.approval.roles).toEqual({});
    expect(settings.approval.escalationChain).toEqual([{ role: "owner", waitSeconds: 86_400 }]);
    expect(settings.approval.enabledChannels).toEqual(["console"]);
    expect(changes).toEqual([]);
  });

  it("workflow override beats workspace override for approval knobs", () => {
    const { settings, changes } = loadSettings({
      env: ENV,
      workspace: { approval: { pollIntervalMs: 100, escalationChain: [{ role: "owner", waitSeconds: 60 }] } },
      workflow: { approval: { pollIntervalMs: 20 } },
    });
    expect(settings.approval.pollIntervalMs).toBe(20);
    expect(settings.approval.escalationChain).toEqual([{ role: "owner", waitSeconds: 60 }]);
    expect(changes).toEqual([
      { path: "approval.pollIntervalMs", layer: "workspace" },
      { path: "approval.escalationChain", layer: "workspace" },
      { path: "approval.pollIntervalMs", layer: "workflow" },
    ]);
  });

  it("the HumanLayer API key comes only from env and is redacted elsewhere", () => {
    const withKey = { ...ENV, SPEEDAI_HUMANLAYER_API_KEY: "hl-key-test" };
    const { settings } = loadSettings({ env: withKey });
    expect(settings.approval.humanlayerApiKey).toBe("hl-key-test");
    const withoutKey = loadSettings({ env: ENV });
    expect(withoutKey.settings.approval.humanlayerApiKey).toBeUndefined();
  });

  it("a humanlayerApiKey in an override layer is rejected with the env var named", () => {
    const badWorkspace = { approval: { humanlayerApiKey: "leak" } };
    expect(() => loadSettings({ env: ENV, workspace: badWorkspace as never })).toThrow(new RegExp(OPTIONAL_SECRET_ENV["approval.humanlayerApiKey"]));
    expect(() => loadSettings({ env: ENV, workflow: badWorkspace as never })).toThrow(new RegExp(OPTIONAL_SECRET_ENV["approval.humanlayerApiKey"]));
  });

  it("enabling the email channel without its config fails with the missing keys named", () => {
    expect(() => loadSettings({ env: ENV, workspace: { approval: { enabledChannels: ["email"] } } })).toThrow(/approval\.email/);
    expect(() =>
      loadSettings({ env: ENV, workspace: { approval: { enabledChannels: ["email"], email: { ownerAddress: "owner@example.test", replyFolder: "Approvals" } } } }),
    ).not.toThrow();
  });

  it("enabling the humanlayer channel requires both its base URL and the env key", () => {
    expect(() => loadSettings({ env: ENV, workspace: { approval: { enabledChannels: ["humanlayer"] } } })).toThrow(/humanlayer/);
    expect(() =>
      loadSettings({ env: ENV, workspace: { approval: { enabledChannels: ["humanlayer"], humanlayer: { baseUrl: "https://humanlayer.example.test" } } } }),
    ).toThrow(/SPEEDAI_HUMANLAYER_API_KEY/);
    expect(() =>
      loadSettings({
        env: { ...ENV, SPEEDAI_HUMANLAYER_API_KEY: "hl-key" },
        workspace: { approval: { enabledChannels: ["humanlayer"], humanlayer: { baseUrl: "https://humanlayer.example.test" } } },
      }),
    ).not.toThrow();
  });
});

describe("quality settings (M3)", () => {
  it("falls back to package defaults — drift gates, harness gates, no judge configured", () => {
    const { settings, changes } = loadSettings({ env: ENV });
    expect(settings.quality.pollIntervalMs).toBe(60_000);
    expect(settings.quality.driftWindow).toBe("24h");
    expect(settings.quality.alertCooldown).toBe("6h");
    expect(settings.quality.minVerdictsForDrift).toBe(10);
    expect(settings.quality.harnessMinAccuracy).toBeCloseTo(0.9);
    expect(settings.quality.judge).toBeUndefined();
    expect(changes).toEqual([]);
  });

  it("workflow override beats workspace override; the judge sub-object merges shallowly", () => {
    const { settings, changes } = loadSettings({
      env: ENV,
      workspace: { quality: { accuracyDropThreshold: 0.1, judge: { modelId: "judge-a" } } },
      workflow: { quality: { accuracyDropThreshold: 0.2, judge: { modelId: "judge-b" } } },
    });
    expect(settings.quality.accuracyDropThreshold).toBeCloseTo(0.2);
    expect(settings.quality.judge).toEqual({ modelId: "judge-b" });
    expect(changes).toEqual([
      { path: "quality.accuracyDropThreshold", layer: "workspace" },
      { path: "quality.judge.modelId", layer: "workspace" },
      { path: "quality.accuracyDropThreshold", layer: "workflow" },
      { path: "quality.judge.modelId", layer: "workflow" },
    ]);
  });
});

describe("routing settings (M3)", () => {
  it("falls back to package defaults — default policy on the mock model, guarded default budget", () => {
    const { settings, changes } = loadSettings({ env: ENV });
    expect(settings.routing.defaultPolicy).toBe("default");
    expect(settings.routing.policies.default.modelId).toBe("mock-model");
    expect(settings.routing.policies.cascade).toEqual({ cheapModelId: "mock-model", strongModelId: "mock-model", confidenceThreshold: 0.7 });
    expect(settings.routing.budgets["*"]).toEqual({ softUsd: 5, hardUsd: 10, windowDays: 30 });
    expect(changes).toEqual([]);
  });

  it("workflow override beats workspace override; per-policy entries merge shallowly; budgets replace wholesale", () => {
    const { settings, changes } = loadSettings({
      env: ENV,
      workspace: {
        routing: {
          policies: { "cost-capped": { modelId: "cheap-a" } },
          budgets: { ws1: { softUsd: 1, hardUsd: 2, windowDays: 7 } },
        },
      },
      workflow: {
        routing: {
          defaultPolicy: "cost-capped",
          policies: { "cost-capped": { modelId: "cheap-b" } },
          budgets: { "*": { softUsd: 3, hardUsd: 4, windowDays: 14 } },
        },
      },
    });
    expect(settings.routing.defaultPolicy).toBe("cost-capped");
    expect(settings.routing.policies["cost-capped"].modelId).toBe("cheap-b");
    expect(settings.routing.budgets).toEqual({ "*": { softUsd: 3, hardUsd: 4, windowDays: 14 } });
    expect(changes.filter((change) => change.layer === "workflow")).toEqual([
      { path: "routing.defaultPolicy", layer: "workflow" },
      { path: "routing.policies.cost-capped.modelId", layer: "workflow" },
      { path: "routing.budgets", layer: "workflow" },
    ]);
  });

  it("rejects an unknown policy name with an actionable error", () => {
    expect(() => loadSettings({ env: ENV, workspace: { routing: { defaultPolicy: "fastest" as never } } })).toThrow(/routing\.defaultPolicy/);
  });
});
