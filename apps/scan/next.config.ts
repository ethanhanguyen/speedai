import type { NextConfig } from "next";

// Same pattern as the console: workspace SDK packages ship as TypeScript source
// (NodeNext, .ts-extension imports) — this app transpiles them instead of
// duplicating types. Node-runtime libraries stay external. The wizard lives at
// /scan (the historical funnel URL); the bare domain redirects to the site.
// Cloud Run deploy = standalone self-contained bundle (same as the marketing site).
const nextConfig: NextConfig = {
  output: "standalone",
  transpilePackages: ["@speedai/scan-rubric", "@speedai/config"],
  serverExternalPackages: ["nodemailer", "pino", "posthog-node"],
  redirects: async () => [{ source: "/", destination: "https://speedaitech.com", permanent: false }],
};

export default nextConfig;
