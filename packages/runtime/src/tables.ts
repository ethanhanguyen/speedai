// The runtime tables as declared sets (invariant 1): the wiring check introspects
// the live DB against these, and every non-generated column must appear in the
// code paths that write it. One declared list per table — no drift possible.
import type { TableSpec } from "@speedai/audit";

export const RUNTIME_MIGRATION_FILES = ["0001_runtime_init.sql"] as const;

/** Columns of runtime.tasks and the paths that write them (queue.ts, executor.ts). */
const TASKS_COLUMNS = ["id", "workspace_id", "trigger", "title", "payload", "priority", "status", "run_id", "created_at"] as const;
const TASKS_WRITER_COLUMNS = ["id", "workspace_id", "trigger", "title", "payload", "priority", "status", "run_id"] as const;

/** Columns of runtime.tool_executions and the paths that write them (idempotency.ts). */
const TOOL_EXECUTIONS_COLUMNS = ["workspace_id", "idempotency_key", "tool", "result", "executed_at"] as const;
const TOOL_EXECUTIONS_WRITER_COLUMNS = ["workspace_id", "idempotency_key", "tool", "result"] as const;

export const RUNTIME_TABLE_SPECS: readonly TableSpec[] = [
  {
    schema: "runtime",
    table: "tasks",
    columns: TASKS_COLUMNS,
    writerColumns: TASKS_WRITER_COLUMNS,
    generatedColumns: ["created_at"],
  },
  {
    schema: "runtime",
    table: "tool_executions",
    columns: TOOL_EXECUTIONS_COLUMNS,
    writerColumns: TOOL_EXECUTIONS_WRITER_COLUMNS,
    generatedColumns: ["executed_at"],
  },
];
