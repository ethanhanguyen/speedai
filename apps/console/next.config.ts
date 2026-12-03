import type { NextConfig } from "next";

// Workspace SDK packages ship as TypeScript source (NodeNext, .ts-extension
// imports) — the console transpiles them instead of duplicating types.
const nextConfig: NextConfig = {
  transpilePackages: ["@speedai/audit", "@speedai/config", "@speedai/approval", "@speedai/console-kit"],
  // Node-runtime libraries used by the server handlers: keep them external so
  // Turbopack never bundles the durable-execution SDK's optional telemetry
  // imports (they load lazily at runtime, as in every other package).
  serverExternalPackages: ["@dbos-inc/dbos-sdk", "postgres", "pino"],
};

export default nextConfig;
