// Queue read/claim path. Claims are atomic (UPDATE ... WHERE status='queued'), the
// per-workspace concurrency cap is enforced in the claim batch (config-driven,
// invariant 3), and claimed rows move to 'running' — the workflow that starts next
// owns all task.state audit events, so a crash between claim and start is repaired
// by executor reconciliation, never by silent loss.
import type { Sql } from "postgres";
import type { TaskTrigger } from "./intake.ts";

export interface QueuedTask {
  id: string;
  workspaceId: string;
  trigger: TaskTrigger;
  title: string;
  payload: Record<string, unknown>;
  priority: number;
  /** Set atomically at claim time via runIdFor — deterministic across recovery. */
  runId: string;
}

/** The canonical run id for a task: `run_<task id>`, assigned at claim time. */
export function runIdFor(taskId: string): string {
  return `run_${taskId}`;
}

export interface ClaimOptions {
  maxBatchSize: number;
  perWorkspaceConcurrency: number;
}

interface TaskRow {
  id: string;
  workspace_id: string;
  trigger: string;
  title: string;
  payload: unknown;
  priority: number;
}

/**
 * Claim up to maxBatchSize queued tasks (priority ASC, FIFO within a priority),
 * at most perWorkspaceConcurrency per workspace, atomically. Racy workers may lose
 * individual rows to the status guard — at-least-once by design.
 */
export async function claimQueuedTasks(sql: Sql, options: ClaimOptions, gate?: { excludeWorkspaces?: readonly string[] }): Promise<QueuedTask[]> {
  const excluded = gate?.excludeWorkspaces ?? [];
  const candidates = excluded.length > 0
    ? await sql`
      SELECT id, workspace_id, trigger, title, payload, priority
      FROM runtime.tasks
      WHERE status = 'queued' AND workspace_id <> ALL(${excluded}::text[])
      ORDER BY priority ASC, created_at ASC
      LIMIT ${options.maxBatchSize}
    `
    : await sql`
      SELECT id, workspace_id, trigger, title, payload, priority
      FROM runtime.tasks
      WHERE status = 'queued'
      ORDER BY priority ASC, created_at ASC
      LIMIT ${options.maxBatchSize}
    `;

  const inFlight = await sql`
    SELECT workspace_id, count(*)::int AS running
    FROM runtime.tasks
    WHERE status = 'running'
    GROUP BY workspace_id
  `;
  const runningByWorkspace = new Map<string, number>(
    inFlight.map((row) => [String(row.workspace_id), Number(row.running)]),
  );

  const selected: string[] = [];
  const claimedPerWorkspace = new Map<string, number>();
  for (const row of candidates as unknown as TaskRow[]) {
    const workspaceId = String(row.workspace_id);
    const claimed = (claimedPerWorkspace.get(workspaceId) ?? 0) + (runningByWorkspace.get(workspaceId) ?? 0);
    if (claimed >= options.perWorkspaceConcurrency) {
      continue;
    }
    claimedPerWorkspace.set(workspaceId, (claimedPerWorkspace.get(workspaceId) ?? 0) + 1);
    selected.push(String(row.id));
  }
  if (selected.length === 0) {
    return [];
  }

  const claimedRows = await sql`
    UPDATE runtime.tasks
    SET status = 'running', run_id = 'run_' || id::text
    WHERE id = ANY(${selected}::uuid[]) AND status = 'queued'
    RETURNING id, workspace_id, trigger, title, payload, priority
  `;

  // UPDATE ... RETURNING order is physical, not the candidate order — restore the
  // priority/FIFO order the claim promised.
  const rank = new Map(selected.map((id, index) => [id, index]));
  const claimed = (claimedRows as unknown as (TaskRow & { payload: Record<string, unknown> })[]).map((row) => ({
    id: row.id,
    workspaceId: row.workspace_id,
    trigger: row.trigger as TaskTrigger,
    title: row.title,
    payload: row.payload,
    priority: row.priority,
    runId: runIdFor(row.id),
  }));
  return claimed.sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
}
