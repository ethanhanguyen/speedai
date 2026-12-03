-- memory schema (M4): engagement-scoped typed records + the case entity.
-- workspace_id on every table from day one (invariant 1).
-- Multi-workspace isolation is enforced at the SCHEMA level: row-level security
-- policies bind every row to the workspace declared in the session variable
-- `speedai.workspace_id` (set per transaction by the memory client). A
-- connection that fails to declare its workspace sees nothing and can insert
-- nothing — cross-workspace leakage is a denied query, not an app-layer hope.
CREATE TABLE IF NOT EXISTS memory.cases (
  id           uuid PRIMARY KEY,
  workspace_id text NOT NULL,
  title        text NOT NULL,
  status       text NOT NULL DEFAULT 'open',
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cases_workspace_required CHECK (workspace_id <> ''),
  CONSTRAINT cases_title_required CHECK (title <> '')
);

CREATE TABLE IF NOT EXISTS memory.records (
  id            uuid PRIMARY KEY,
  workspace_id  text NOT NULL,
  case_id       uuid REFERENCES memory.cases(id),
  kind          text NOT NULL,
  thread_key    text,
  payload       jsonb NOT NULL,
  produced_by_task_id uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT records_workspace_required CHECK (workspace_id <> ''),
  CONSTRAINT records_kind_required CHECK (kind <> '')
);

CREATE INDEX IF NOT EXISTS memory_records_ws_thread_idx ON memory.records (workspace_id, thread_key, created_at);
CREATE INDEX IF NOT EXISTS memory_records_ws_case_idx ON memory.records (workspace_id, case_id, created_at);
CREATE INDEX IF NOT EXISTS memory_cases_ws_idx ON memory.cases (workspace_id, created_at);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'speedai_app') THEN
    CREATE ROLE speedai_app LOGIN;
  END IF;
END
$$;

REVOKE ALL ON memory.cases, memory.records FROM PUBLIC;
GRANT USAGE ON SCHEMA memory TO speedai_app;
GRANT INSERT, SELECT, UPDATE ON memory.cases, memory.records TO speedai_app;

ALTER TABLE memory.cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE memory.records ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS memory_cases_ws_isolation ON memory.cases;
CREATE POLICY memory_cases_ws_isolation ON memory.cases
  USING (workspace_id = current_setting('speedai.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('speedai.workspace_id', true));

DROP POLICY IF EXISTS memory_records_ws_isolation ON memory.records;
CREATE POLICY memory_records_ws_isolation ON memory.records
  USING (workspace_id = current_setting('speedai.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('speedai.workspace_id', true));
