// Idempotency tests: forced double-delivery of a consequential tool call executes
// the effect exactly once; a claim left NULL by a crashed attempt re-executes.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLogger } from "@speedai/config";
import type { RuntimeTestDb } from "./testing.ts";
import { createRuntimeTestDb } from "./testing.ts";
import { argsDigest, executeIdempotent, idempotencyKey } from "./idempotency.ts";

let db: RuntimeTestDb;
const log = createLogger({ log: { level: "error" } }, { workspaceId: "test" });
const WS = "ws-idem";

beforeAll(async () => {
  db = await createRuntimeTestDb();
}, 60_000);

afterAll(async () => {
  await db?.stop();
}, 60_000);

describe("executeIdempotent", () => {
  it("executes once under forced double delivery and returns the stored result both times", async () => {
    let executions = 0;
    const run = async (): Promise<{ sent: boolean }> => {
      executions += 1;
      return { sent: true };
    };
    const key = idempotencyKey("send-email", argsDigest({ to: "a@example.com" }));

    const first = await executeIdempotent(db.appSql, { workspaceId: WS, key, tool: "send-email", log }, run);
    const second = await executeIdempotent(db.appSql, { workspaceId: WS, key, tool: "send-email", log }, run);

    expect(executions).toBe(1);
    expect(first).toEqual({ sent: true });
    expect(second).toEqual({ sent: true });

    const rows = await db.appSql`SELECT tool, result FROM runtime.tool_executions WHERE workspace_id = ${WS} AND idempotency_key = ${key}`;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.tool).toBe("send-email");
    expect(rows[0]?.result).toEqual({ sent: true });
  });

  it("re-executes when a previous attempt died mid-execution (NULL stored result)", async () => {
    const key = idempotencyKey("charge-card", argsDigest({ amount: 1 }));
    await db.appSql`
      INSERT INTO runtime.tool_executions (workspace_id, idempotency_key, tool, result)
      VALUES (${WS}, ${key}, 'charge-card', NULL)
    `;
    let executions = 0;
    const result = await executeIdempotent(
      db.appSql,
      { workspaceId: WS, key, tool: "charge-card", log },
      async () => {
        executions += 1;
        return { charged: executions };
      },
    );

    expect(executions).toBe(1);
    expect(result).toEqual({ charged: 1 });
    const rows = await db.appSql`SELECT result FROM runtime.tool_executions WHERE workspace_id = ${WS} AND idempotency_key = ${key}`;
    expect(rows[0]?.result).toEqual({ charged: 1 });
  });

  it("scopes keys per workspace — the same key in another workspace executes again", async () => {
    const key = idempotencyKey("send-email", argsDigest({ to: "b@example.com" }));
    let executions = 0;
    const run = async (): Promise<string> => {
      executions += 1;
      return "ok";
    };
    await executeIdempotent(db.appSql, { workspaceId: WS, key, tool: "send-email", log }, run);
    await executeIdempotent(db.appSql, { workspaceId: "ws-idem-2", key, tool: "send-email", log }, run);
    expect(executions).toBe(2);
  });
});
