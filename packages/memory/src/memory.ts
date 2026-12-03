// Engagement-scoped typed memory + the case entity (M4). Every record is
// workspace-scoped at the SCHEMA level (RLS policies in the migration bind rows
// to the workspace declared per transaction), so cross-workspace leakage is a
// denied query — the adversarial isolation tests prove it, not just a code
// comment.
import { randomUUID } from "node:crypto";
import { runMigrations } from "@speedai/audit";
import { z } from "zod";
import type { Sql } from "postgres";
import { join } from "node:path";

export const MEMORY_MIGRATION_FILES = ["0001_memory_init.sql"] as const;

/** Run the memory migrations as the migration/admin role (table owner). */
export function migrateMemory(adminSql: Sql): Promise<void> {
  return runMigrations(adminSql, {
    schema: "memory",
    ledgerTable: "migrations",
    dir: join(import.meta.dirname, "migrations"),
    files: MEMORY_MIGRATION_FILES,
  });
}

// ---------------------------------------------------------------- typed records --

/**
 * Typed record kinds (invariant: typed records, not freeform JSON). Each kind
 * declares its payload schema — a write failing validation fails loudly.
 */
export const RecordSchemas = {
  /** A decision made on a thread (e.g. an approved reply) — recalled on later runs. */
  decision: z.strictObject({ summary: z.string().min(1) }),
  /** A freeform engagement note scoped to a case. */
  note: z.strictObject({ text: z.string().min(1) }),
} as const satisfies Record<string, z.ZodType>;

export type RecordKind = keyof typeof RecordSchemas;
export type RecordPayload<K extends RecordKind> = z.output<(typeof RecordSchemas)[K]>;

export interface MemoryRecord<K extends RecordKind = RecordKind> {
  id: string;
  kind: K;
  payload: RecordPayload<K>;
  caseId: string | null;
  threadKey: string | null;
  producedByTaskId: string | null;
  createdAt: string;
}

export interface MemoryCase {
  caseId: string;
  title: string;
  status: string;
  createdAt: string;
}

export interface MemoryWrite {
  workspaceId: string;
  kind: RecordKind;
  payload: unknown;
  caseId?: string | undefined;
  threadKey?: string | undefined;
  /** The task that produced the record (attribution; validated by the isolation suite). */
  taskId?: string | undefined;
}

export interface MemoryStore {
  /** Create a long-lived engagement (the case entity runs attach to). */
  createCase(input: { workspaceId: string; title: string }): Promise<{ caseId: string }>;
  /** Write one typed record; the kind's schema validates the payload at write. */
  record<K extends RecordKind>(input: MemoryWrite & { kind: K; payload: RecordPayload<K> }): Promise<{ recordId: string }>;
  /** Newest-first records on one thread, capped at `limit` (caller's config knob). */
  byThread(input: { workspaceId: string; threadKey: string; limit: number }): Promise<MemoryRecord[]>;
  /** Newest-first records attached to one case. */
  byCase(input: { workspaceId: string; caseId: string; limit: number }): Promise<MemoryRecord[]>;
  /** One case by id, or null — scoped to the workspace, never cross-readable. */
  getCase(input: { workspaceId: string; caseId: string }): Promise<MemoryCase | null>;
}

// The session variable the RLS policies bind rows to — one name, declared in the
// migration and consumed here; renaming it means renaming both, never one.
const WORKSPACE_GUC = "speedai.workspace_id";

export function createMemoryStore(options: { sql: Sql; log: { info: (obj: Record<string, unknown>, msg: string) => void } }): MemoryStore {
  const { sql, log } = options;

  /** Run fn inside a transaction whose RLS identity is the declared workspace. */
  async function scoped<T>(workspaceId: string, fn: (tx: Sql) => Promise<T>): Promise<T> {
    return (await sql.begin(async (tx) => {
      await tx.unsafe(`SELECT set_config('${WORKSPACE_GUC}', $1, true)`, [workspaceId]);
      return fn(tx as unknown as Sql);
    })) as T;
  }

  return {
    async createCase({ workspaceId, title }) {
      const caseId = randomUUID();
      await scoped(workspaceId, async (tx) => {
        await tx`
          INSERT INTO memory.cases (id, workspace_id, title)
          VALUES (${caseId}::uuid, ${workspaceId}, ${title})
        `;
      });
      log.info({ workspaceId, caseId, title }, "case created");
      return { caseId };
    },
    async record(input) {
      const schema = RecordSchemas[input.kind];
      const parsed = schema.safeParse(input.payload);
      if (!parsed.success) {
        throw new Error(
          `memory: record of kind "${input.kind}" failed payload validation — ${parsed.error.issues.map((issue) => issue.message).join("; ")}`,
        );
      }
      const recordId = randomUUID();
      await scoped(input.workspaceId, async (tx) => {
        await tx`
          INSERT INTO memory.records (id, workspace_id, case_id, kind, thread_key, payload, produced_by_task_id)
          VALUES (${recordId}::uuid, ${input.workspaceId},
                  ${input.caseId ?? null}::uuid, ${input.kind}, ${input.threadKey ?? null},
                  ${tx.json(parsed.data as never)},
                  ${input.taskId ?? null}::uuid)
        `;
      });
      log.info({ workspaceId: input.workspaceId, kind: input.kind, threadKey: input.threadKey ?? null, taskId: input.taskId ?? null }, "memory record written");
      return { recordId };
    },
    async byThread({ workspaceId, threadKey, limit }) {
      if (!Number.isInteger(limit) || limit < 1) {
        throw new Error(`memory: byThread requires a positive integer limit, got ${String(limit)}`);
      }
      return scoped(workspaceId, async (tx) => {
        const rows = await tx`
          SELECT id, kind, payload, case_id, thread_key, produced_by_task_id, created_at
          FROM memory.records
          WHERE thread_key = ${threadKey}
          ORDER BY created_at DESC, id DESC
          LIMIT ${limit}
        `;
        return (rows as unknown as RecordRow[]).map(toRecord);
      });
    },
    async byCase({ workspaceId, caseId, limit }) {
      if (!Number.isInteger(limit) || limit < 1) {
        throw new Error(`memory: byCase requires a positive integer limit, got ${String(limit)}`);
      }
      return scoped(workspaceId, async (tx) => {
        const rows = await tx`
          SELECT id, kind, payload, case_id, thread_key, produced_by_task_id, created_at
          FROM memory.records
          WHERE case_id = ${caseId}::uuid
          ORDER BY created_at DESC, id DESC
          LIMIT ${limit}
        `;
        return (rows as unknown as RecordRow[]).map(toRecord);
      });
    },
    async getCase({ workspaceId, caseId }) {
      return scoped(workspaceId, async (tx) => {
        const rows = await tx`
          SELECT id, title, status, created_at FROM memory.cases WHERE id = ${caseId}::uuid
        `;
        const row = (rows as unknown as { id: string; title: string; status: string; created_at: Date }[])[0];
        if (row === undefined) {
          return null;
        }
        return { caseId: row.id, title: row.title, status: row.status, createdAt: row.created_at.toISOString() };
      });
    },
  };
}

interface RecordRow {
  id: string;
  kind: string;
  payload: unknown;
  case_id: string | null;
  thread_key: string | null;
  produced_by_task_id: string | null;
  created_at: Date;
}

function toRecord(row: RecordRow): MemoryRecord {
  return {
    id: row.id,
    kind: row.kind as RecordKind,
    payload: row.payload as never,
    caseId: row.case_id,
    threadKey: row.thread_key,
    producedByTaskId: row.produced_by_task_id,
    createdAt: row.created_at.toISOString(),
  };
}

/** Thread key for an email sender — the normalized address, nothing else. */
export function threadKeyForSender(from: string): string {
  const address = from.match(/<([^>]+)>/)?.[1] ?? from;
  return address.trim().toLowerCase();
}
