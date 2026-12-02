-- runtime schema (M1b): durable task queue + idempotency store.
-- workspace_id on every table from day one (invariant 1).
-- These are mutable operational state (unlike the append-only audit log): the app
-- role gets UPDATE/DELETE here, but the audit log stays INSERT/SELECT only.
CREATE SCHEMA IF NOT EXISTS runtime;

CREATE TABLE IF NOT EXISTS runtime.tasks (
  id           uuid PRIMARY KEY,
  workspace_id text NOT NULL,
  trigger      text NOT NULL,
  title        text NOT NULL,
  payload      jsonb NOT NULL DEFAULT '{}'::jsonb,
  priority     integer NOT NULL DEFAULT 0,
  status       text NOT NULL DEFAULT 'queued',
  run_id       text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tasks_workspace_required CHECK (workspace_id <> ''),
  CONSTRAINT tasks_status_valid CHECK (status IN ('queued', 'running', 'completed', 'failed', 'escalated'))
);

-- Dequeue path: status + priority + created_at (queue.ts); workspace status rollup.
CREATE INDEX IF NOT EXISTS tasks_dequeue_idx ON runtime.tasks (status, priority, created_at);
CREATE INDEX IF NOT EXISTS tasks_ws_status_idx ON runtime.tasks (workspace_id, status);

-- Idempotency store for consequential tool calls (at-least-once delivery, execute-once).
-- result starts NULL while an execution is in flight; the executing worker fills it in.
CREATE TABLE IF NOT EXISTS runtime.tool_executions (
  workspace_id    text NOT NULL,
  idempotency_key text NOT NULL,
  tool            text NOT NULL,
  result          jsonb,
  executed_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, idempotency_key)
);

REVOKE ALL ON runtime.tasks FROM PUBLIC;
REVOKE ALL ON runtime.tool_executions FROM PUBLIC;
GRANT USAGE ON SCHEMA runtime TO speedai_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON runtime.tasks TO speedai_app;
GRANT SELECT, INSERT, UPDATE ON runtime.tool_executions TO speedai_app;
