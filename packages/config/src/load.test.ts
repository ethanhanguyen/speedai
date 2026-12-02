import { describe, expect, it } from "vitest";
import { loadSettings } from "./load.ts";
import { SECRET_ENV } from "./schema.ts";

const ENV = { [SECRET_ENV["db.url"]]: "postgres://localhost:5432/speedai_test" } as Record<string, string | undefined>;

describe("loadSettings precedence", () => {
  it("falls back to package defaults when no overrides are given", () => {
    const { settings, changes } = loadSettings({ env: ENV });
    expect(settings.log.level).toBe("info");
    expect(settings.audit.insertBatchSize).toBe(100);
    expect(settings.audit.replayPageSize).toBe(500);
    expect(settings.audit.exportChunkSize).toBe(1000);
    expect(settings.db.url).toBe(ENV[SECRET_ENV["db.url"]]);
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
      workspace: { log: { level: "debug" }, audit: { insertBatchSize: 10 } },
      workflow: { log: { level: "warn" } },
    });
    expect(settings.log.level).toBe("warn");
    expect(settings.audit.insertBatchSize).toBe(10);
    expect(changes).toEqual([
      { path: "log.level", layer: "workspace" },
      { path: "audit.insertBatchSize", layer: "workspace" },
      { path: "log.level", layer: "workflow" },
    ]);
  });

  it("secret comes only from env — a db section in any override is rejected", () => {
    const badWorkspace = { db: { url: "postgres://leak" } };
    expect(() => loadSettings({ env: ENV, workspace: badWorkspace as never })).toThrow(/may only come from env/);
    expect(() => loadSettings({ env: ENV, workflow: badWorkspace as never })).toThrow(/may only come from env/);
  });

  it("a missing required secret fails with the env var named", () => {
    expect(() => loadSettings({ env: {} })).toThrow(new RegExp(SECRET_ENV["db.url"]));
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
