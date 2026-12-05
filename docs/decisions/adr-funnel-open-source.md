# ADR — the closed-source funnel app is retired; the scan is stateless and open source

Date: 2026-12-04 · Status: executed

## Decision

The closed-source funnel application (`speedai-website`, Cloud Run us-central1,
deployed 2026-06-14) is retired entirely and replaced by the open-source
Ground Truth Review (`apps/scan` in this repo, Cloud Run `speedai-scan`,
us-west1). `app.speedaitech.com` now serves the open-source scan.

## What the old app was

It had grown into a full closed-source SaaS: an LLM-powered "Profit Scan"
(`AI_MODEL: deepseek/…`), a Dealroom demo, Google auth, Stripe billing, Twilio
SMS, an admin surface, and client-document uploads (`speedai-website-uploads`
bucket). Every part of that contradicted the four standards the company claims:
its code could not be inspected, its funnel used an AI model without a stated
derivation, and it accepted client content.

## What replaced it

- `apps/scan`: the Ground Truth Review — deterministic scoring by a published
  rubric (`docs/scan-rubric.md`), zero client content, and NO data storage at
  all: the resume/report token is a signed payload carrying the answers; email
  is the only delivery. The human review pass is enforced by the flow itself:
  the client's receipt email carries no document; the owner's review email is
  the only place the deliverable link exists.
- No database anywhere in the scan's deployment (no Cloud SQL, no Firestore) —
  the server keeps nothing.
- Deploy path: `scripts/deploy-scan.sh` → Cloud Build → Cloud Run (same
  Cloud-Build-not-local-Docker decision as the marketing site).

## What was destroyed (after export)

Exported to `gs://speedai-website-archive-498215` (COLDLINE) before deletion:

1. `speedai-website-uploads` bucket (~68 MB — demo fixture documents by their
   naming and size; preserved, not trusted)
2. Firestore `(default)` database export (rate-limit store and whatever the old
   app persisted)

Then deleted: the `speedai-website` service, the uploads bucket, the Firestore
database, all 24 Secret Manager entries it referenced (Stripe, Twilio, Google
auth, ZOHO SMTP, GCP service account, Mistral, Firecrawl, Vercel AI,
allowed-emails, reminder token, admin email), the `cloud-run-source-deploy`
Artifact Registry (its images), and the `run-sources-speedai-498215-us-central1`
bucket (its uploaded build sources). Old artifacts now survive only in the
archive bucket.

## Consequences

- The funnel entry tool is inspectable like the operations layer — the brand
  claim "we ask you to check" now covers the scan itself.
- The Dealroom demo is retired on principle; its section points at the repo.
- Funnel analytics are first-party-safe: structural events only (counts, not
  content). The consented rubric-calibration events (Phase E input side) extend
  the same rule — derived, low-cardinality scores only (verdicts, band indices,
  counts, rubric version); free text never ships in any event, and analytics
  ids are random per submission, never derived from answers.
- Anything needing persistence in the future (e.g., the Phase-E measured
  results) starts empty and gets its own design — nothing was carried over.
