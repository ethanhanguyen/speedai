#!/usr/bin/env bash
# Deploys apps/scan (the Ground Truth Review) to GCP Cloud Run — the same
# Cloud-Build-not-local-Docker path as the marketing site (see
# docs/decisions/adr-marketing-site-cloud-build.md). The scan is STATELESS: it
# needs no database — only its signing key, SMTP relay, and PostHog token.
#
# Prereqs:
#   - gcloud authenticated as ethan.hanguyen@gmail.com (same as marketing)
#   - Secret Manager entries (created once by the operator):
#       scan-signing-secret  → SPEEDAI_SCAN_SECRET
#       scan-smtp-url        → SPEEDAI_SCAN_SMTP_URL
#       scan-posthog-key     → SPEEDAI_SCAN_POSTHOG_KEY
#   - SPEEDAI_WORKSPACE_OVERRIDES carries scan.notifyEmail (review mailbox)
#
# Usage:
#   GCP_PROJECT_ID=speedai-498215 scripts/deploy-scan.sh
set -euo pipefail

PROJECT_ID="${GCP_PROJECT_ID:?Set GCP_PROJECT_ID (expected: speedai-498215)}"
REGION="${GCP_REGION:-us-west1}"
SERVICE="speedai-scan"
EXPECTED_ACCOUNT="ethan.hanguyen@gmail.com"
AR_REPO="speedai-site"
IMAGE="${REGION}-docker.pkg.dev/${PROJECT_ID}/${AR_REPO}/scan:latest"
NOTIFY_EMAIL="${SCAN_NOTIFY_EMAIL:-info@speedaitech.com}"

CURRENT_ACCOUNT="$(gcloud config get-value account 2>/dev/null || true)"
if [[ "$CURRENT_ACCOUNT" != "$EXPECTED_ACCOUNT" ]]; then
  echo "error: gcloud is authenticated as '${CURRENT_ACCOUNT:-none}', expected '${EXPECTED_ACCOUNT}'." >&2
  echo "       run: gcloud auth login ${EXPECTED_ACCOUNT} && gcloud config set project ${PROJECT_ID}" >&2
  exit 1
fi

echo "==> project: ${PROJECT_ID} · region: ${REGION}"
gcloud builds submit . \
  --config apps/scan/cloudbuild.yaml \
  --project "$PROJECT_ID" \
  --substitutions "_IMAGE=${IMAGE}"

echo "==> deploying to Cloud Run: ${SERVICE} (stateless — no database)"
gcloud run deploy "$SERVICE" \
  --image "$IMAGE" \
  --region "$REGION" \
  --project "$PROJECT_ID" \
  --allow-unauthenticated \
  --set-secrets "SPEEDAI_SCAN_SECRET=scan-signing-secret:latest,SPEEDAI_SCAN_SMTP_URL=scan-smtp-url:latest,SPEEDAI_SCAN_POSTHOG_KEY=scan-posthog-key:latest" \
  --set-env-vars "SPEEDAI_WORKSPACE_OVERRIDES={\"scan\":{\"notifyEmail\":\"${NOTIFY_EMAIL}\"}}" \
  --quiet

echo "==> deployed:"
gcloud run services describe "$SERVICE" --region "$REGION" --project "$PROJECT_ID" --format "value(status.url)"
