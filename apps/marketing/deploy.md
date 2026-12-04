# apps/marketing — speedaitech.com (services site)

The rewritten services site: positioning "anyone can build an AI demo. We make it
production-ready", organized around four standards (every action visible / nothing acts
without you / quality watched over time / access fenced in by design). Zero performance
figures anywhere — see the footer's "How we make claims".

```sh
pnpm --filter @speedai-apps/marketing dev     # local
pnpm --filter @speedai-apps/marketing build   # production build (standalone output)
```

## Deploy (GCP Cloud Run — prepared, not executed)

Project `speedai-498215`, deploy account `ethan.hanguyen@gmail.com`.

**Builds happen in Cloud Build, never on local Docker** — the script only uploads source
and calls Google's APIs. Decision record:
`docs/decisions/adr-marketing-site-cloud-build.md`.

```sh
gcloud auth login ethan.hanguyen@gmail.com
GCP_PROJECT_ID=speedai-498215 scripts/deploy-marketing.sh
```

The script: enables the needed APIs, creates the Artifact Registry repo
(`speedai-site`) if missing, builds the image via Cloud Build
(`apps/marketing/cloudbuild.yaml`, repo-root context, `.gcloudignore` keeps the
upload small), deploys the Cloud Run service `speedai-marketing` (default region
`us-west1`, override with `GCP_REGION`), and prints the service URL.

## Domain flip — speedaitech.com (deliberate, separate act)

When ready, create the domain mapping and add the A/AAAA records it prints at the
DNS provider:

```sh
gcloud beta run domain-mappings create --service speedai-marketing \
  --domain speedaitech.com --region us-west1 --project speedai-498215
gcloud beta run domain-mappings describe --domain speedaitech.com \
  --region us-west1 --project speedai-498215
```

Plan: **apex (`speedaitech.com`) → this site (apps/marketing)**; the platform
docs mirror (currently `apps/site`) moves to **`docs.speedaitech.com`** (same
procedure, its own Cloud Run service + domain mapping).
