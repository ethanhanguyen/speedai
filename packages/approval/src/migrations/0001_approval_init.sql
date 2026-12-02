-- approval schema (M2a): the persistent approval queue and the append-only
-- decision records. workspace_id on every table from day one (invariant 1).
-- requests is mutable operational state (status/chain progress/delivery tracking);
-- decisions is append-only (like the audit log): the app role gets INSERT/SELECT
-- only — no update/delete path exists anywhere in code.
CREATE SCHEMA IF NOT EXISTS approval;

CREATE TABLE IF NOT EXISTS approval.requests (
  id                 text PRIMARY KEY,
  workspace_id       text NOT NULL,
  task_id            text NOT NULL,
  run_id             text NOT NULL,
  tool               text NOT NULL,
  risk_level         text NOT NULL,
  summary            text NOT NULL,
  status             text NOT NULL DEFAULT 'pending',
  requested_at       timestamptz NOT NULL DEFAULT now(),
  chain_index        integer NOT NULL DEFAULT 0,
  delivered_channels text[] NOT NULL DEFAULT '{}',
  CONSTRAINT requests_workspace_required CHECK (workspace_id <> ''),
  CONSTRAINT requests_status_valid CHECK (status IN ('pending', 'decided'))
);

-- The approval queue is read by status (pending first) per workspace — the console
-- approvals card (M2b) projects from these rows.
CREATE INDEX IF NOT EXISTS requests_pending_idx ON approval.requests (status, workspace_id, requested_at);

CREATE TABLE IF NOT EXISTS approval.decisions (
  approval_id  text PRIMARY KEY,
  workspace_id text NOT NULL,
  decision     text NOT NULL,
  actor        text NOT NULL,
  args         jsonb,
  channel      text NOT NULL,
  decided_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT decisions_workspace_required CHECK (workspace_id <> ''),
  CONSTRAINT decisions_kind_valid CHECK (decision IN ('approve', 'reject', 'modify'))
);

REVOKE ALL ON approval.requests FROM PUBLIC;
REVOKE ALL ON approval.decisions FROM PUBLIC;
GRANT USAGE ON SCHEMA approval TO speedai_app;
GRANT SELECT, INSERT, UPDATE ON approval.requests TO speedai_app;
-- Append-only decisions: no UPDATE, no DELETE — enforced by permission, not by discipline.
GRANT SELECT, INSERT ON approval.decisions TO speedai_app;
