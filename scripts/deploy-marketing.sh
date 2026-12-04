#!/usr/bin/env bash
# Deploys apps/marketing (speedaitech.com) to GCP Cloud Run.
#
# Prereqs:
#   - gcloud installed and authenticated as ethan.hanguyen@gmail.com
#   - GCP project speedai-498215 with billing enabled
#   - (first run) permissions to enable Cloud Build / Artifact Registry / Cloud Run
#
# Usage:
#   GCP_PROJECT_ID=speedai-498215 scripts/deploy-marketing.sh
#
# The speedaitech.com domain mapping is documented but NOT executed here —
# flipping DNS is a deliberate, separate act. See apps/marketing/deploy.md.
set -euo pipefail

PROJECT_ID="${GCP_PROJECT_ID:?Set GCP_PROJECT_ID (expected: speedai-498215)}"
REGION="${GCP_REGION:-us-west1}"
SERVICE="speedai-marketing"
EXPECTED_ACCOUNT="ethan.hanguyen@gmail.com"
AR_REPO="speedai-site"
IMAGE="${REGION}-docker.pkg.dev/${PROJECT_ID}/${AR_REPO}/marketing:latest"

CURRENT_ACCOUNT="$(gcloud config get-value account 2>/dev/null || true)"
if [[ "$CURRENT_ACCOUNT" != "$EXPECTED_ACCOUNT" ]]; then
  echo "error: gcloud is authenticated as '${CURRENT_ACCOUNT:-none}', expected '${EXPECTED_ACCOUNT}'." >&2
  echo "       run: gcloud auth login ${EXPECTED_ACCOUNT} && gcloud config set project ${PROJECT_ID}" >&2
  exit 1
fi

echo "==> project: ${PROJECT_ID} · region: ${REGION}"
gcloud services enable cloudbuild.googleapis.com artifactregistry.googleapis.com run.googleapis.com --project "$PROJECT_ID" --quiet

if ! gcloud artifacts repositories describe "$AR_REPO" --location="$REGION" --project="$PROJECT_ID" >/dev/null 2>&1; then
  echo "==> creating Artifact Registry repo: ${AR_REPO}"
  gcloud artifacts repositories create "$AR_REPO" --repository-format=docker --location="$REGION" --project="$PROJECT_ID" --quiet
fi

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_ROOT"

echo "==> building image via Cloud Build"
gcloud builds submit . \
  --config apps/marketing/cloudbuild.yaml \
  --project "$PROJECT_ID" \
  --substitutions "_IMAGE=${IMAGE}"

echo "==> deploying to Cloud Run: ${SERVICE}"
gcloud run deploy "$SERVICE" \
  --image "$IMAGE" \
  --region "$REGION" \
  --project "$PROJECT_ID" \
  --allow-unauthenticated \
  --quiet

URL="$(gcloud run services describe "$SERVICE" --region "$REGION" --project "$PROJECT_ID" --format 'value(status.url)')"
echo
echo "Deployed: ${URL}"
echo
echo "speedaitech.com domain mapping — run manually when ready (then add the"
echo "A/AAAA records it prints at your DNS provider):"
echo "  gcloud beta run domain-mappings create --service ${SERVICE} --domain speedaitech.com --region ${REGION} --project ${PROJECT_ID}"
echo "  gcloud beta run domain-mappings describe --domain speedaitech.com --region ${REGION} --project ${PROJECT_ID}"
