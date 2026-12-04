import type { NextConfig } from "next";

// The services marketing site is standalone (no SDK imports) and deploys to
// Cloud Run as a self-contained bundle — hence `output: "standalone"`.
const nextConfig: NextConfig = {
  output: "standalone",
};

export default nextConfig;
