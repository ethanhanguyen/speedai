#!/usr/bin/env node
// check:config (invariant 3 — NO MAGIC NUMBERS / HARDCODED VALUES), real
// implementation as of M3. Numeric thresholds in domain directories are already
// eslint-enforced (no-magic-numbers in eslint.config.mjs). This check covers
// what a numeric lint cannot see, over non-test sources in domain packages:
//
//   1. Provider/model names inside string literals — a model id may appear only
//      in packages/config (the typed price table) or in test/dev harness files
//      that bind the mock model. Domain code resolving "the cheap model" by
//      hardcoded name would bypass config entirely.
//   2. Cron expressions inside string literals — schedules live in config
//      (architecture.md: the deploying app owns the timer).
//   3. The quality/routing settings sections must exist in the schema — a
//      silently deleted section would strand every knob that documents itself
//      as config-driven.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const DOMAIN_PACKAGES = ["packages/audit", "packages/runtime", "packages/approval", "packages/quality", "packages/routing", "packages/console-kit", "packages/artifacts", "packages/connect", "packages/memory"];
const APP_DIRS = ["apps", "workflows"];
const MODEL_NAME_PATTERN = /gpt|claude|gemini|deepgram|whisper|openai|anthropic|sonnet|haiku|opus|llama|mistral|ollama/i;
// Five whitespace-separated fields of cron vocabulary — a schedule, not prose.
const CRON_PATTERN = /^[\d*,/-]+\s+[\d*,/-]+\s+[\d*,/-]+\s+[\d*,/-]+\s+[\d*,/-]+\s*$/;
// The config default sentinel: the deliberate unconfigured-model id whose entire
// purpose is to make unpriced spend fail loudly. Referencing it to bind a mock
// is not a hardcoded provider choice.
const ALLOWED_MODEL_IDS = new Set(["mock-model"]);

const problems = [];

const SKIP_DIRS = new Set(["node_modules", "dist", "build", ".next", ".git", "coverage"]);

function listSourceFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) {
      continue;
    }
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...listSourceFiles(full));
    } else if (entry.endsWith(".ts") && !entry.endsWith(".test.ts")) {
      out.push(full);
    }
  }
  return out;
}

function stripComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .split("\n")
    .map((line) => line.replace(/\/\/.*$/, ""))
    .join("\n");
}

function scanLiterals(file, text) {
  const clean = stripComments(text);
  // Escape-aware literal lexing: \-escapes inside a string are consumed, so a
  // string like "line\n" cannot desynchronize quote pairing (which would
  // mis-scan the rest of the file).
  const literal = /(['"`])((?:\\.|(?!\1)[^\\])*)\1/g;
  for (const match of clean.matchAll(literal)) {
    const value = match[2] ?? "";
    if (MODEL_NAME_PATTERN.test(value) && !ALLOWED_MODEL_IDS.has(value.trim())) {
      problems.push(`${file}: string literal "${value}" names a model/provider — model ids live in the typed price table and routing policies in packages/config (invariant 3)`);
    }
    if (CRON_PATTERN.test(value)) {
      problems.push(`${file}: string literal "${value}" looks like a cron expression — schedules live in config (invariant 3)`);
    }
  }
}

for (const pkg of DOMAIN_PACKAGES) {
  let files = [];
  try {
    files = listSourceFiles(join(pkg, "src"));
  } catch {
    continue; // package scaffolded without src yet
  }
  for (const file of files) {
    scanLiterals(file, readFileSync(file, "utf8"));
  }
}

for (const root of APP_DIRS) {
  let files = [];
  try {
    files = listSourceFiles(root);
  } catch {
    continue;
  }
  for (const file of files) {
    scanLiterals(file, readFileSync(file, "utf8"));
  }
}

const schema = readFileSync(join("packages", "config", "src", "schema.ts"), "utf8");
for (const section of ["QualitySettingsSchema", "RoutingSettingsSchema"]) {
  if (!schema.includes(section)) {
    problems.push(`packages/config/src/schema.ts: settings section ${section} is missing — knobs documented as config-driven would have nowhere to live`);
  }
}

if (problems.length > 0) {
  console.error(`check:config — ${String(problems.length)} violation(s):`);
  for (const problem of problems) {
    console.error(`  ${problem}`);
  }
  process.exit(1);
}
console.log("check:config — no hardcoded model ids, cron expressions, or missing config sections (numeric thresholds are eslint-enforced in domain dirs)");
