-- Info asks (M3.5 askHuman): a request gains a kind — "action" (approve/reject,
-- the M2a path, backfilled as the default) or "info" (the run asks a question and
-- waits for a typed answer). Info asks carry the question and the JSON-schema
-- shape of the expected answer; the decision record carries the typed answer.
-- risk_level becomes nullable: an info ask carries no risk level.
ALTER TABLE approval.requests
  ADD COLUMN kind          text   NOT NULL DEFAULT 'action',
  ADD COLUMN question      text,
  ADD COLUMN answer_schema jsonb;

ALTER TABLE approval.requests
  ALTER COLUMN risk_level DROP NOT NULL;

-- The console's approvals card lists pending questions first — the owner's
-- answer queue, projected per workspace.
CREATE INDEX IF NOT EXISTS requests_kind_pending_idx ON approval.requests (kind, status, workspace_id, requested_at);

-- "answer" joins approve/reject/modify: an info request is decided by answering.
-- CHECK constraints cannot be altered in place — drop and recreate with the
-- extended set. Existing rows satisfy the wider constraint unchanged.
ALTER TABLE approval.decisions DROP CONSTRAINT decisions_kind_valid;
ALTER TABLE approval.decisions
  ADD COLUMN answer jsonb,
  ADD CONSTRAINT decisions_kind_valid CHECK (decision IN ('approve', 'reject', 'modify', 'answer'));
