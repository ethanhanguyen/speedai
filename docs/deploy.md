# Deploy — `docker compose up` (M4)

One command brings up the full stack: durable worker (the inbox reference app),
owner console, Postgres (app store + DBOS system store), rustfs (S3-compatible
artifact storage — MinIO's community images were removed from Docker Hub in
Oct 2025 and the community edition archived in Feb 2026), and a one-shot
bootstrap that migrates every schema.

## Local dev without Docker

```sh
pnpm install
pnpm dev:console             # embedded Postgres + inbox reference app + console
```

One command boots the embedded Postgres (the same harness the tests use),
runs the seeded inbox end-to-end through the durable runtime, and starts the
Next.js console against the same audit log — no Docker, no external services,
zero API cost (mock model). The console prints its URL (default
`http://localhost:3100`, simple mode; `/power` for the run list and audit
explorer). `pnpm dev:inbox` runs the worker alone and prints where the
run-history JSON files land.

## Fresh deploy

```sh
cp .env.example .env          # fill in the passwords/secrets
docker compose up -d --build  # build + migrate + start
```

The timed fresh-deploy run is recorded in the M4 task report (acceptance gate:
under 15 minutes on a clean machine, image pulls included).

## What runs where

| Service | Role | Notes |
|---|---|---|
| `bootstrap` | one-shot migrations | audit + runtime + approval + memory schemas, run as the migration role; the worker/console never migrate |
| `worker` | durable runs | inbox app (queue, approval gateway, quality passes, artifacts, memory); email adapter follows `connect.email.provider` (mock fixtures or production IMAP) |
| `console` | owner console | both modes; projects the audit log read-only |
| `scan` | Ground Truth Review funnel | **stateless — stores nothing** (answers travel in signed tokens; email is the delivery); needs `SPEEDAI_SCAN_SECRET` + `scan.notifyEmail` override; no DB, no migration |
| `postgres` | two stores | `speedai` (app data) + `speedai_dbos_system` (durable-execution checkpoints), separate databases on one instance |
| `artifacts` (+`artifacts-setup`) | artifact storage (rustfs, S3-compatible) | used when `artifacts.driver` is `s3`; the `local` driver uses a volume-backed `.artifacts` directory |

## Configuration surface (invariant 3)

- **DSNs and secrets**: env only — `SPEEDAI_DATABASE_URL`,
  `SPEEDAI_DBOS_SYSTEM_URL`, `SPEEDAI_S3_ACCESS_KEY_ID`,
  `SPEEDAI_S3_SECRET_ACCESS_KEY`, `SPEEDAI_IMAP_PASSWORD`,
  `SPEEDAI_ASR_API_KEY`, `SPEEDAI_SCAN_SECRET`, `SPEEDAI_SCAN_SMTP_URL`,
  `SPEEDAI_SCAN_POSTHOG_KEY`. Never in config files; overrides carrying them are
  rejected at load.
- **Everything else** (SLAs, retry counts, budgets, prices, provider choices,
  the artifacts driver, the email provider, extraction model ids): typed zod
  config via the documented precedence chain — package defaults → workspace
  override (`SPEEDAI_WORKSPACE_OVERRIDES` JSON, shared by all processes) →
  workflow override. `.env.example` shows a full override example.

## Default admin/workspace bootstrap

A workspace is configuration, not a seed row: `console.workspaceId` names the
workspace every process serves (default `inbox`). Approval roles/SLA chains and
budgets are workspace overrides. After `bootstrap` completes, the deployment is
live; the first `config.changed` events are emitted by the runtime at start so
the audit log records what was configured.

## Model wiring (extraction + classification)

Model instances (LLM/VLM providers) are bound at the app entry —
`apps/inbox/src/worker.ts` for production, `apps/inbox/src/dev.ts` for the
zero-cost demo (mock model). A configured model id that is unpriced
(`runtime.pricing.models`) fails at startup; one with no instance fails loudly
at extraction time, never silently skipping.

## Written tradeoffs (M4 spike decisions)

- **PDF extraction: pure-TS `unpdf`, not docling.** docling's Python runtime +
  model weights would dominate the fresh-deploy time (the <15min acceptance
  gate) and add a sidecar to the compose stack for v0's text-layer needs.
  Scanned (image-only) PDFs are out of scope for the text extractor — the VLM
  path covers image documents. Revisit if table-fidelity requirements arrive
  (M5 packs).
- **Audio ASR: Deepgram over HTTP, not a faster-whisper sidecar.** Same
  deploy-time argument: an HTTP call with a config-selected model keeps the
  stack single-runtime; the ASR key is an env-only optional secret.
- **Email provider: IMAP first; Microsoft Graph deferred.** One transport,
  exercised for real, before a second one is written. The `EmailAdapter`
  interface is the seam a Graph adapter lands behind.
