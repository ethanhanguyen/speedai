import { describe, expect, it } from "vitest";
import { loadSettings } from "./load.ts";
import { SECRET_ENV } from "./schema.ts";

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
