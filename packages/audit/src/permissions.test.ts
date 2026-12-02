import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appendEvents } from "./writer.ts";
import type { AuditEventInput } from "./registry.ts";
import type { AuditTestDb } from "./testing.ts";
import { createAuditTestDb } from "./testing.ts";

const WS = "ws-perms";

let db: AuditTestDb;

beforeEach(async () => {
  db = await createAuditTestDb();
}, 60_000);

afterEach(async () => {
  await db?.stop();
}, 60_000);

describe("append-only enforcement", () => {
  it("app role can insert and select but cannot UPDATE, DELETE, or DROP history", async () => {
    const event: AuditEventInput = {
      type: "task.intake",
      workspaceId: WS,
      taskId: "t-1",
      runId: "r-1",
      payload: { trigger: "manual", title: "permission probe" },
    };
    await appendEvents(db.appSql, [event], { batchSize: 1 });

    await expect(db.appSql`UPDATE audit.audit_events SET event_type = 'tampered'`).rejects.toThrow(/permission denied/i);
    await expect(db.appSql`DELETE FROM audit.audit_events`).rejects.toThrow(/permission denied/i);
    await expect(db.appSql`DROP TABLE audit.audit_events`).rejects.toThrow(/must be owner/i);

    // The untouched event is still exactly what was written.
    const rows = await db.appSql`SELECT event_type, workspace_id FROM audit.audit_events`;
    expect(rows).toHaveLength(1);
    expect(String(rows[0]?.event_type)).toBe("task.intake");
  }, 60_000);
});
