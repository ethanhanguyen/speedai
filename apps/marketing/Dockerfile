# syntax=docker/dockerfile:1
# Build context is the REPO ROOT (see apps/marketing/cloudbuild.yaml):
#   docker build -f apps/marketing/Dockerfile .
FROM node:22-alpine AS build
WORKDIR /repo
RUN corepack enable

# Workspace manifests first for maximal layer caching.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/marketing/package.json apps/marketing/package.json
COPY apps/marketing/tsconfig.json apps/marketing/tsconfig.json
RUN pnpm install --filter @speedai-apps/marketing --frozen-lockfile

COPY apps/marketing apps/marketing
RUN pnpm --filter @speedai-apps/marketing build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production \
    HOSTNAME=0.0.0.0 \
    PORT=8080
COPY --from=build /repo/apps/marketing/.next/standalone ./
COPY --from=build /repo/apps/marketing/.next/static ./apps/marketing/.next/static
COPY --from=build /repo/apps/marketing/public ./apps/marketing/public
EXPOSE 8080
CMD ["node", "apps/marketing/server.js"]
