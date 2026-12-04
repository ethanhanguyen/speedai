-- The scan's whole schema: structural answers only — no client content, by design.
-- Read by BOTH scripts/bootstrap.ts (admin role, deploy.md invariant: apps never
-- migrate) and apps/scan/src/server/db.ts (dev/testing) — one implementation.
CREATE SCHEMA IF NOT EXISTS scan;
CREATE TABLE IF NOT EXISTS scan.sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'draft',
  ip_hash text NOT NULL DEFAULT '',
  stage1 jsonb NOT NULL DEFAULT '{}'::jsonb,
  stage2 jsonb NOT NULL DEFAULT '[]'::jsonb,
  consent boolean NOT NULL DEFAULT false,
  email text NOT NULL DEFAULT '',
  document jsonb
);
CREATE INDEX IF NOT EXISTS sessions_ip_hash_idx ON scan.sessions (ip_hash, created_at);

-- Same lock-down pattern as audit/runtime: the restricted app role gets exactly
-- the rights the scan app needs — the migration role keeps ownership.
GRANT USAGE ON SCHEMA scan TO speedai_app;
GRANT SELECT, INSERT, UPDATE ON scan.sessions TO speedai_app;
