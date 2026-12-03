// Memory store tests (M4): typed-record roundtrip, thread recall, case scoping —
// and the adversarial multi-workspace isolation suite. RLS is the enforcement:
// cross-workspace reads return nothing, cross-workspace writes are denied, and a
// connection that never declares its workspace sees nothing at all.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuditTestDb, type AuditTestDb } from "@speedai/audit/testing";
import { createMemoryStore, migrateMemory, threadKeyForSender, type MemoryStore } from "./index.ts";

let db: AuditTestDb;
let memory: MemoryStore;

const WS_A = "ws-a";
const WS_B = "ws-b";

beforeAll(async () => {
  db = await createAuditTestDb();
  await migrateMemory(db.adminSql);
  memory = createMemoryStore({ sql: db.appSql, log: { info: () => undefined } });
}, 60_000);

afterAll(async () => {
  await db?.stop();
}, 60_000);

describe("memory records", () => {
  it("writes a typed record and recalls it newest-first by thread", async () => {
    await memory.record({ workspaceId: WS_A, kind: "decision", payload: { summary: "approved refund reply" }, threadKey: threadKeyForSender("Bob <bob@acme.com>") });
    await memory.record({ workspaceId: WS_A, kind: "decision", payload: { summary: "approved second reply" }, threadKey: threadKeyForSender("bob@acme.com") });

    const records = await memory.byThread({ workspaceId: WS_A, threadKey: "bob@acme.com", limit: 10 });
    expect(records.length).toBe(2);
    expect(records[0]?.payload).toEqual({ summary: "approved second reply" });
    expect(records[0]?.kind).toBe("decision");
  });

  it("threadKeyForSender normalizes display-name addresses to the bare address", () => {
    expect(threadKeyForSender("Bob <Bob@Acme.COM>")).toBe("bob@acme.com");
    expect(threadKeyForSender("carol@acme.com")).toBe("carol@acme.com");
  });

  it("rejects a payload that fails the kind's schema — loud, never silent", async () => {
    await expect(
      memory.record({ workspaceId: WS_A, kind: "decision", payload: { summary: "" } }),
    ).rejects.toThrow(/failed payload validation/);
  });
});

describe("case entity", () => {
  it("creates a case, scopes records to it, and reads it back", async () => {
    const { caseId } = await memory.createCase({ workspaceId: WS_A, title: "Acme onboarding" });
    await memory.record({ workspaceId: WS_A, kind: "note", payload: { text: "kickoff call held" }, caseId });
    const records = await memory.byCase({ workspaceId: WS_A, caseId, limit: 10 });
    expect(records.length).toBe(1);
    expect(records[0]?.caseId).toBe(caseId);
    const found = await memory.getCase({ workspaceId: WS_A, caseId });
    expect(found?.title).toBe("Acme onboarding");
  });
});

describe("multi-workspace isolation (adversarial)", () => {
  it("a workspace cannot recall another workspace's thread records", async () => {
    await memory.record({ workspaceId: WS_A, kind: "decision", payload: { summary: "ws-a secret decision" }, threadKey: "shared@acme.com" });
    const leaked = await memory.byThread({ workspaceId: WS_B, threadKey: "shared@acme.com", limit: 10 });
    expect(leaked).toEqual([]);
  });

  it("a workspace cannot resolve another workspace's case", async () => {
    const { caseId } = await memory.createCase({ workspaceId: WS_A, title: "private case" });
    expect(await memory.getCase({ workspaceId: WS_B, caseId })).toBeNull();
    const leaked = await memory.byCase({ workspaceId: WS_B, caseId, limit: 10 });
    expect(leaked).toEqual([]);
  });

  it("a connection that never declares its workspace sees and writes nothing (RLS default-deny)", async () => {
    const rows = await db.appSql`SELECT * FROM memory.records`;
    expect(rows.length).toBe(0);
    await expect(
      db.appSql`INSERT INTO memory.records (id, workspace_id, kind, payload) VALUES (gen_random_uuid(), ${WS_A}, 'decision', '{"summary":"x"}'::jsonb)`,
    ).rejects.toThrow(/row-level security|violates row-level/i);
  });

  it("an UPDATE crossing workspaces touches nothing", async () => {
    await memory.record({ workspaceId: WS_A, kind: "decision", payload: { summary: "a-record" }, threadKey: "t1@x.com" });
    // WS_B's identity is declared; WS_A's rows are invisible, so the UPDATE matches zero rows.
    const result = await db.appSql.begin(async (tx) => {
      await tx.unsafe(`SELECT set_config('speedai.workspace_id', $1, true)`, [WS_B]);
      return tx.unsafe(`UPDATE memory.records SET payload = '{"summary":"hijacked"}'::jsonb WHERE thread_key = 't1@x.com' RETURNING id`);
    });
    expect(result.length).toBe(0);
  });
});
