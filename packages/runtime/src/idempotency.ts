// Idempotency for consequential tool calls (at-least-once delivery, execute-once).
// The claim is an INSERT ... ON CONFLICT DO NOTHING: exactly one worker wins a given
// (workspace_id, idempotency_key); losers read the stored result instead of
// re-executing. A NULL result means a previous attempt died mid-execution — the
// retry re-executes (at-least-once) and fills the result in.
import { createHash } from "node:crypto";
import type { Logger } from "@speedai/config";
import type { Sql } from "postgres";

export function idempotencyKey(tool: string, argsDigest: string): string {
  return createHash("sha256").update(`${tool}\n${argsDigest}`).digest("hex");
}

/**
 * Replay-stable approval identity: derived from the run, the tool, and the exact
 * args — a DBOS step replay after a crash re-derives the SAME id, so the approval
 * queue keeps one row and the human's decision survives the restart (M2a). Within
 * a run, a repeated identical consequential call resolves to the already-decided
 * approval instead of re-asking the human.
 */
export function approvalIdFor(runId: string, tool: string, argsDigest: string): string {
  return `apr_${createHash("sha256").update(`${runId}\n${tool}\n${argsDigest}`).digest("hex")}`;
}

export function argsDigest(args: unknown): string {
  // Key ordering of JSON.stringify follows property insertion order; stable-stringify
  // is unnecessary here because the digest only needs to be deterministic per call
  // site, and call sites construct args programmatically.
  return createHash("sha256").update(JSON.stringify(args) ?? "null").digest("hex");
}

/**
 * Execute once per (workspace, key): inserts the claim, executes the tool, stores the
 * result. Returns the first execution's result on every later delivery. Concurrency:
 * two workers with the same key — one inserts, the other reads a NULL result and
 * re-executes (at-least-once); the last write wins on the stored result.
 */
export async function executeIdempotent<T>(
  sql: Sql,
  params: { workspaceId: string; key: string; tool: string; log: Logger },
  run: () => Promise<T>,
): Promise<T> {
  const inserted = await sql`
    INSERT INTO runtime.tool_executions (workspace_id, idempotency_key, tool, result)
    VALUES (${params.workspaceId}, ${params.key}, ${params.tool}, NULL)
    ON CONFLICT (workspace_id, idempotency_key) DO NOTHING
    RETURNING idempotency_key
  `;
  if (inserted.length > 0) {
    const result = await run();
    await sql`
      UPDATE runtime.tool_executions
      SET result = ${sql.json(result ?? null)}
      WHERE workspace_id = ${params.workspaceId} AND idempotency_key = ${params.key}
    `;
    return result;
  }

  const existing = await sql`
    SELECT result FROM runtime.tool_executions
    WHERE workspace_id = ${params.workspaceId} AND idempotency_key = ${params.key}
  `;
  const row = existing[0];
  if (row === undefined) {
    // The claim vanished between conflict and read: another attempt finished, stored
    // its result, and a later retention pass removed it. Re-execute rather than fail.
    params.log.warn({ tool: params.tool }, "idempotency claim vanished between conflict and read — re-executing");
    return run();
  }
  const stored = row.result as T | null;
  if (stored === null) {
    // A previous attempt claimed the key but died before storing a result: re-execute.
    params.log.warn({ tool: params.tool }, "idempotency claim has no stored result (previous attempt died mid-execution) — re-executing");
    const result = await run();
    await sql`
      UPDATE runtime.tool_executions
      SET result = ${sql.json(result ?? null)}
      WHERE workspace_id = ${params.workspaceId} AND idempotency_key = ${params.key}
    `;
    return result;
  }
  params.log.info({ tool: params.tool }, "idempotent redelivery — returning stored result without re-executing");
  return stored;
}
