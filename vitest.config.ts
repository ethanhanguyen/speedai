import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["{packages,apps,workflows}/*/src/**/*.test.ts"],
    passWithNoTests: true,
  },
});
