import type { NextConfig } from "next";

// Same pattern as the console: workspace SDK packages ship as TypeScript source
// (NodeNext, .ts-extension imports) — this app transpiles them instead of
// duplicating types. Node-runtime libraries stay external.
const nextConfig: NextConfig = {
  transpilePackages: ["@speedai/scan-rubric", "@speedai/config"],
  serverExternalPackages: ["postgres", "nodemailer", "pino", "posthog-node"],
};

export default nextConfig;
