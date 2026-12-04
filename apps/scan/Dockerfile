# syntax=docker/dockerfile:1
# Build context is the REPO ROOT (see apps/scan/cloudbuild.yaml) — same shape as
# apps/marketing. The stateless scan needs NO database: runtime env is the
# signing key, the SMTP relay, and the PostHog key (all Secret Manager/env).
FROM node:22-alpine AS build
WORKDIR /repo
RUN corepack enable

# Workspace manifests first for maximal layer caching.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/config/package.json packages/config/package.json
COPY packages/scan-rubric/package.json packages/scan-rubric/package.json
COPY apps/scan/package.json apps/scan/package.json
COPY apps/scan/tsconfig.json apps/scan/tsconfig.json
RUN pnpm install --filter @speedai/scan-rubric --filter @speedai/config --filter @speedai-apps/scan --frozen-lockfile

COPY packages/config packages/config
COPY packages/scan-rubric packages/scan-rubric
COPY apps/scan apps/scan
RUN pnpm --filter @speedai-apps/scan build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production \
    HOSTNAME=0.0.0.0 \
    PORT=8080
COPY --from=build /repo/apps/scan/.next/standalone ./
COPY --from=build /repo/apps/scan/.next/static ./apps/scan/.next/static
EXPOSE 8080
CMD ["node", "apps/scan/server.js"]
