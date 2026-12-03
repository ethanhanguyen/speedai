import type { NextConfig } from "next";

// The marketing site reads the repo's own docs/*.md at request time (the docs
// mirror) — no build-time copy step, so docs and site never drift.
const nextConfig: NextConfig = {
  // No SDK transpilation needed here: the site is intentionally standalone
  // (it must keep working even while SDK packages change under it).
};

export default nextConfig;
