# ADR — marketing site builds happen in Cloud Build, never on local Docker

*apps/marketing (speedaitech.com) deploy · Dec 2026*

## Decision

All image builds for the marketing site (`apps/marketing`) run in **Google Cloud Build**.
Nothing may be built on the local machine's Docker daemon.

## Context

`scripts/deploy-marketing.sh` deploys via:

```sh
gcloud builds submit . --config apps/marketing/cloudbuild.yaml --substitutions "_IMAGE=..."
gcloud run deploy speedai-marketing --image ...
```

The `cloudbuild.yaml` build step uses the `gcr.io/cloud-builders/docker` image. This step
executes **on Google's infrastructure** — the word "docker" names the builder image, not the
machine running it. The local machine only uploads a ~2 MB source tarball (kept small by
`.gcloudignore`) and then calls the Cloud Run deploy API.

The `apps/marketing/Dockerfile` exists as the recipe Cloud Build executes; it is never
consumed by a local `docker build`.

## Why

1. **Reproducibility** — every deploy builds from the same clean environment, not whatever
   is cached on whichever laptop ran the command.
2. **No local dependency** — a builder without Docker installed can deploy (the entire tool
   chain is `gcloud`).
3. **Auditability** — every build has a Cloud Build log URL tied to the project
   (`console.cloud.google.com/cloud-build/builds/...`), consistent with the repo's
   receipts-first standing rules.

## Consequences

- Deploys require only `gcloud` + auth as `ethan.hanguyen@gmail.com` on project
  `speedai-498215`.
- Source upload size is bounded by `.gcloudignore` (root-anchored patterns only — a bare
  `Dockerfile` pattern once excluded `apps/marketing/Dockerfile` from the upload and failed
  the build with "no such file or directory"; root-anchor ignore entries like `/Dockerfile`).
- Build logs live in Cloud Build, not in local shell history.

## Status

Accepted. Do not switch to local `docker build && docker push` pipelines.
