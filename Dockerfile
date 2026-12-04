# Single image for both app processes (M4): the same workspace image runs the
# durable worker (inbox app) and the owner console. TS runs via tsx (inbox) and
# next (console); no build isolation beyond node_modules pruning.
FROM node:22-alpine

RUN corepack enable
WORKDIR /app

# Dependency layer first — the workspace lockfile changes far less often than source.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/audit/package.json packages/audit/
COPY packages/config/package.json packages/config/
COPY packages/routing/package.json packages/routing/
COPY packages/runtime/package.json packages/runtime/
COPY packages/approval/package.json packages/approval/
COPY packages/quality/package.json packages/quality/
COPY packages/console-kit/package.json packages/console-kit/
COPY packages/artifacts/package.json packages/artifacts/
COPY packages/connect/package.json packages/connect/
COPY packages/memory/package.json packages/memory/
COPY apps/inbox/package.json apps/inbox/
COPY apps/console/package.json apps/console/
COPY apps/site/package.json apps/site/
COPY apps/marketing/package.json apps/marketing/
COPY apps/scan/package.json apps/scan/
COPY packages/scan-rubric/package.json packages/scan-rubric/
COPY workflows/dealflow/package.json workflows/dealflow/
COPY workflows/contracts/package.json workflows/contracts/
RUN pnpm install --frozen-lockfile

# Source + runtime scaffolding (migrations are read from package source dirs).
COPY packages ./packages
COPY apps ./apps
COPY workflows ./workflows
COPY scripts ./scripts
COPY tsconfig.base.json tsconfig.json vitest.config.ts eslint.config.mjs ./

# Next.js needs a build to serve production; the worker is plain TS.
RUN pnpm --filter @speedai-apps/console exec next build
RUN pnpm --filter @speedai-apps/scan exec next build

# Default command: the durable worker. The console service overrides it.
CMD ["pnpm", "--filter", "@speedai-apps/inbox", "exec", "tsx", "src/worker.ts"]
