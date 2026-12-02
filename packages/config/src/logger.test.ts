import { Writable } from "node:stream";
import { describe, expect, it } from "vitest";
import { createLogger } from "./logger.ts";
import { SECRET_ENV } from "./schema.ts";

function lineSink(): { writable: Writable; lines: Array<Record<string, unknown>> } {
  const lines: Array<Record<string, unknown>> = [];
  const writable = new Writable({
    write(chunk, _enc, cb) {
      lines.push(JSON.parse(String(chunk)) as Record<string, unknown>);
      cb();
    },
  });
  return { writable, lines };
}

describe("createLogger", () => {
  it("binds workspaceId/taskId/runId onto every line", () => {
    const { writable, lines } = lineSink();
    const logger = createLogger({ log: { level: "info" } }, { workspaceId: "ws-1", taskId: "t-1", runId: "r-1" }, writable);
    logger.info("hello");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ workspaceId: "ws-1", taskId: "t-1", runId: "r-1", msg: "hello" });
  });

  it("omits unbound task/run ids instead of writing null noise", () => {
    const { writable, lines } = lineSink();
    const logger = createLogger({ log: { level: "info" } }, { workspaceId: "ws-1" }, writable);
    logger.info("hello");
    expect(lines[0]).toMatchObject({ workspaceId: "ws-1" });
    expect(lines[0]).not.toHaveProperty("taskId");
    expect(lines[0]).not.toHaveProperty("runId");
  });

  it("redacts secret-typed settings paths wherever they appear", () => {
    const { writable, lines } = lineSink();
    const logger = createLogger({ log: { level: "info" } }, { workspaceId: "ws-1" }, writable);
    logger.info({ db: { url: "postgres://whoops" } }, "accidental leak attempt");
    expect(JSON.stringify(lines[0])).not.toContain("postgres://whoops");
    expect(lines[0]).toMatchObject({ db: { url: "[redacted]" } });
  });

  it("keeps SECRET_ENV paths aligned with redaction paths", () => {
    for (const path of Object.keys(SECRET_ENV)) {
      expect(path.split(".")).toHaveLength(2);
    }
  });
});
