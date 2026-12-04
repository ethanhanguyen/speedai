// eslint.config.mjs — invariant rules, enforced from M0 (before product code exists).
// Invariants: no silent failures (no-empty), no magic numbers in domain dirs,
// SDK packages never import apps/workflows, no direct process.env outside packages/config.
import eslint from "@eslint/js";
import globals from "globals";
import importPlugin from "eslint-plugin-import";
import tseslint from "typescript-eslint";

const domainDirs = ["packages/audit/**", "packages/approval/**", "packages/quality/**", "packages/routing/**", "packages/runtime/**", "packages/console-kit/**", "packages/artifacts/**", "packages/connect/**", "packages/memory/**"];

export default tseslint.config(
  {
    ignores: ["**/node_modules/**", "**/dist/**", "**/build/**", "**/.next/**", "**/coverage/**"],
  },
  eslint.configs.recommended,
  ...tseslint.configs.strict,
  {
    files: ["scripts/**/*.mjs"],
    languageOptions: { globals: { ...globals.node } },
  },
  {
    files: ["{packages,apps,workflows}/**/*.ts"],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: { import: importPlugin },
    rules: {
      // Invariant 5 — NO SILENCE: empty catch blocks are forbidden.
      "no-empty": ["error", { allowEmptyCatch: false }],
      // Invariant 6 — surgical, typed code.
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
      "import/order": ["warn", { "newlines-between": "never" }],
    },
  },
  {
    // Invariant 3 — NO MAGIC NUMBERS, scoped to future domain directories.
    files: domainDirs.map((d) => `${d}/*.ts`),
    rules: {
      "no-magic-numbers": [
        "error",
        {
          ignore: [-1, 0, 1],
          ignoreDefaultValues: true,
          enforceConst: true,
        },
      ],
    },
  },
  {
    // Test infrastructure and test files assert concrete values; they are not
    // domain thresholds (which must live in packages/config).
    files: [
      "**/*.test.ts",
      "packages/audit/src/testing.ts",
      "packages/runtime/src/testing.ts",
      "packages/runtime/test/**",
      "apps/inbox/test/**",
    ],
    rules: {
      "no-magic-numbers": "off",
    },
  },
  {
    // Invariant 6 — import boundaries: SDK packages never import apps or workflows.
    files: ["packages/**/*.ts"],
    rules: {
      "import/no-restricted-paths": [
        "error",
        {
          zones: [
            {
              target: "./packages",
              from: "./apps",
              message: "SDK packages must never import apps.",
            },
            {
              target: "./packages",
              from: "./workflows",
              message: "SDK packages must never import workflows.",
            },
          ],
        },
      ],
    },
  },
  {
    // Invariant 3 — no direct process.env reads outside packages/config. Test files
    // and test fixtures bootstrap their own environment (spawning workers, harness
    // DSNs); production code paths may not.
    files: ["{packages,apps,workflows}/**/*.ts"],
    ignores: ["packages/config/**/*.ts", "**/*.test.ts", "packages/runtime/test/**", "apps/inbox/test/**", "workflows/*/test/**", "apps/console/src/dev.ts", "apps/scan/src/dev.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "MemberExpression[property.name='env'][object.name='process'], MemberExpression[property.name='env'][object.object.name='process']",
          message: "Read settings via packages/config (loadSettings). Direct process.env is forbidden.",
        },
      ],
    },
  },
);
