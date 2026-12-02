# @speedai/audit

The append-only spine everything else writes to (invariant 1).

- **Event registry** — zod schemas for the 14 canonical event types, each with declared
  producer(s), consumer(s), and a public/internal surface flag
- **Append-only writer** — insert-only code path; the app DB role gets `INSERT, SELECT`
  only, enforced in the migration, so history cannot be rewritten
- **Reader + replay iterator** — ordered by monotonic `(workspace_id, seq)`, keyset-paged,
  streaming
- **JSONL export** — per workspace + time range, chunked streaming
- **Migrations** — plain SQL, ordered, idempotent; `workspace_id` on every table
- `check:wiring` engine: orphan events, schema drift, never-read/never-written columns
