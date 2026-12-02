-- audit schema, day one (M1a).
-- workspace_id on every table from day one (invariant 1).
-- Append-only enforcement: the app role gets INSERT+SELECT only — no UPDATE/DELETE
-- grant exists anywhere, so history cannot be rewritten even with raw SQL.
CREATE TABLE IF NOT EXISTS audit.audit_events (
  seq          bigserial PRIMARY KEY,
  event_id     uuid NOT NULL DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL,
  task_id      text,
  run_id       text,
  event_type   text NOT NULL,
  payload      jsonb NOT NULL,
  occurred_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT audit_events_workspace_required CHECK (workspace_id <> ''),
  CONSTRAINT audit_events_type_required CHECK (event_type <> '')
);

CREATE INDEX IF NOT EXISTS audit_events_ws_seq_idx ON audit.audit_events (workspace_id, seq);
CREATE INDEX IF NOT EXISTS audit_events_run_idx ON audit.audit_events (workspace_id, run_id, seq);
CREATE INDEX IF NOT EXISTS audit_events_type_idx ON audit.audit_events (workspace_id, event_type, seq);

-- Lock the log down: nobody except the migration owner may touch it, then grant the
-- app role exactly insert+select.
REVOKE ALL ON audit.audit_events FROM PUBLIC;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'speedai_app') THEN
    CREATE ROLE speedai_app LOGIN;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA audit TO speedai_app;
GRANT INSERT, SELECT ON audit.audit_events TO speedai_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA audit TO speedai_app;
