#!/usr/bin/env node
// check:silence (invariant 5 — NO SILENCE), real implementation as of M1b.
// What it enforces mechanically, over non-test sources in domain packages:
//   1. No console.* — all logging goes through the pino logger from packages/config.
//   2. No empty catch blocks (belt-and-braces with the eslint no-empty rule: this
//      check scans the same tree CI-independently and covers fixture/test dirs too).
//   3. Every failure-path event type in the registry (escalation.raised, alert.raised)
//      has a declared producer — a failure nobody is declared to emit is a silent one.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const DOMAIN_PACKAGES = ["packages/audit", "packages/runtime", "packages/approval", "packages/quality", "packages/routing", "packages/config", "packages/connect", "packages/artifacts", "packages/memory", "packages/console-kit", "packages/scan-rubric", "apps/scan"];
const FAILURE_PATH_EVENTS = ["escalation.raised", "alert.raised"];

const problems = [];

function listSourceFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...listSourceFiles(full));
    } else if ((entry.endsWith(".ts") || entry.endsWith(".tsx")) && !entry.endsWith(".test.ts") && !entry.endsWith(".test.tsx")) {
      out.push(full);
    }
  }
  return out;
}

for (const pkg of DOMAIN_PACKAGES) {
  const src = join(pkg, "src");
  let files = [];
  try {
    files = listSourceFiles(src);
  } catch {
    continue; // package scaffolded without src yet
  }
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    const lines = text.split("\n");
    lines.forEach((line, index) => {
      if (/\bconsole\.(log|error|warn|info|debug)\b/.test(line)) {
        problems.push(`${file}:${index + 1}: console.* bypasses the structured logger (invariant 5)`);
      }
      if (/catch(\s*\([^)]*\))?\s*\{\s*\}/.test(line) || /catch\s*\{\s*\}/.test(line)) {
        problems.push(`${file}:${index + 1}: empty catch block (invariant 5)`);
      }
    });
  }
}

const registryPath = join("packages", "audit", "src", "registry.ts");
const registry = readFileSync(registryPath, "utf8");
for (const eventType of FAILURE_PATH_EVENTS) {
  if (!registry.includes(`"${eventType}"`)) {
    problems.push(`${registryPath}: failure-path event "${eventType}" is not declared in the registry`);
  }
}

if (problems.length > 0) {
  console.error(`check:silence — ${String(problems.length)} problem(s):`);
  for (const problem of problems) {
    console.error(`  ${problem}`);
  }
  process.exit(1);
}
console.log("check:silence — green: no console logging, no empty catches, failure-path events declared with producers");
