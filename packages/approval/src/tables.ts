// The approval tables as declared sets (invariant 1), mirroring packages/runtime's
// tables.ts: the wiring check introspects the live DB against these, and every
// non-generated column must be written by a code path. One declared list per table.
import type { TableSpec } from "@speedai/audit";

export const APPROVAL_MIGRATION_FILES = ["0001_approval_init.sql", "0002_info_asks.sql"] as const;

/** Columns of approval.requests and the paths that write them (gateway.ts). */
const REQUESTS_COLUMNS = ["id", "workspace_id", "task_id", "run_id", "tool", "risk_level", "summary", "status", "requested_at", "chain_index", "delivered_channels", "kind", "question", "answer_schema"] as const;
const REQUESTS_WRITER_COLUMNS = ["id", "workspace_id", "task_id", "run_id", "tool", "risk_level", "summary", "status", "chain_index", "delivered_channels", "kind", "question", "answer_schema"] as const;

/** Columns of approval.decisions and the paths that write them (gateway.ts). */
const DECISIONS_COLUMNS = ["approval_id", "workspace_id", "decision", "actor", "args", "answer", "channel", "decided_at"] as const;
const DECISIONS_WRITER_COLUMNS = ["approval_id", "workspace_id", "decision", "actor", "args", "answer", "channel"] as const;

export const APPROVAL_TABLE_SPECS: readonly TableSpec[] = [
  {
    schema: "approval",
    table: "requests",
    columns: REQUESTS_COLUMNS,
    writerColumns: REQUESTS_WRITER_COLUMNS,
    generatedColumns: ["requested_at"],
  },
  {
    schema: "approval",
    table: "decisions",
    columns: DECISIONS_COLUMNS,
    writerColumns: DECISIONS_WRITER_COLUMNS,
    generatedColumns: ["decided_at"],
  },
];
