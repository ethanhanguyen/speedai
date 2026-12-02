import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appendEvents } from "./writer.ts";
import { exportEvents } from "./export.ts";
import type { AuditEventInput } from "./registry.ts";
import type { AuditTestDb } from "./testing.ts";
import { createAuditTestDb } from "./testing.ts";

const WS = "ws-export";

function eventAt(offsetMinutes: number, run: string): AuditEventInput {
  const occurredAt = new Date(Date.UTC(2026, 0, 1, 12, offsetMinutes, 0)).toISOString();
  return {
    type: "task.state",
    workspaceId: WS,
    taskId: "t-1",
    runId: run,
    occurredAt,
    payload: { from: "queued", to: "running", reason: "digest-test" },
  };
}

let db: AuditTestDb;

beforeEach(async () => {
  db = await createAuditTestDb();
}, 60_000);

afterEach(async () => {
  await db?.stop();
}, 60_000);

describe("JSONL export", () => {
  it("produces valid JSONL scoped to workspace + time range, streaming in chunks", async () => {
    await appendEvents(
      db.appSql,
      [eventAt(0, "r-early"), eventAt(5, "r-window"), eventAt(10, "r-window"), eventAt(30, "r-late")],
      { batchSize: 4 },
    );
    // A second workspace must not leak into the export.
    await appendEvents(db.appSql, [{ ...eventAt(5, "r-window"), workspaceId: "ws-other" }], { batchSize: 4 });

    const chunks: string[] = [];
    const count = await exportEvents(
      db.appSql,
      {
        workspaceId: WS,
        from: new Date(Date.UTC(2026, 0, 1, 12, 3, 0)).toISOString(),
        to: new Date(Date.UTC(2026, 0, 1, 12, 15, 0)).toISOString(),
        chunkSize: 1, // force multiple keyset pages through the streaming path
      },
      { write: (chunk) => { chunks.push(chunk); } },
    );

    expect(count).toBe(2);
    const lines = chunks.join("").split("\n").filter((l) => l.length > 0);
    expect(lines).toHaveLength(2);
    const parsed = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(parsed.map((e) => e.type)).toEqual(["task.state", "task.state"]);
    expect(parsed.map((e) => e.runId)).toEqual(["r-window", "r-window"]);
    expect(parsed.every((e) => e.workspaceId === WS)).toBe(true);
    // Every line is valid standalone JSON with the envelope fields present.
    expect(parsed.every((e) => typeof e.seq === "number" && typeof e.eventId === "string")).toBe(true);
  }, 60_000);
});
