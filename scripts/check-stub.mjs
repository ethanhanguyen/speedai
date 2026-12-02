#!/usr/bin/env node
// Stub for the check:* scripts. Real implementations land in later milestones:
//   wiring  -> M1a (event registry orphan/dangling detection)
//   dead    -> M1a+ (knip/ts-prune replace this stub once packages export code)
//   surface -> M2b (console projection coverage)
//   config  -> M3 (magic-value audit)
//   silence -> real implementation since M1b: scripts/check-silence.mjs
// Each stub exits 0 until the real check exists, so CI stays green.

const checks = new Set(["wiring", "dead", "surface", "config", "silence"]);
const name = process.argv[2];

if (!name || !checks.has(name)) {
  console.error(`usage: check-stub.mjs <${[...checks].join("|")}>`);
  process.exit(2);
}

console.log(`check:${name} — stub (passes; real implementation lands in a later milestone)`);
