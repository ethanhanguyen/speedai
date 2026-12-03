// Scenario schema + loader (M3): seeded synthetic cases per workflow. A scenario
// is data — input the workflow runs against, expected values the deterministic
// graders compare. Generation is the workflow's own concern (deterministic from
// its seed); this module validates and orders whatever the workflow provides so
// harness runs are reproducible.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

export const ScenarioSchema = z.object({
  id: z.string().min(1),
  /** Human-readable description — surfaced in harness reports, not graded. */
  description: z.string().min(1).optional(),
  /** What the workflow runs against (workflow-shaped; opaque to this package). */
  input: z.record(z.string(), z.unknown()),
  /** Ground truth keyed by output path — the goal graders' reference values. */
  expected: z.record(z.string(), z.unknown()),
});
export type Scenario = z.infer<typeof ScenarioSchema>;

function listJsonFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...listJsonFiles(full));
    } else if (entry.endsWith(".json")) {
      out.push(full);
    }
  }
  return out.sort();
}

/**
 * Load scenarios from a directory of JSON files. Each file may hold one scenario
 * object or an array of them; the result is ordered by file name then position,
 * so a harness run is deterministic for a given directory state. A malformed
 * scenario fails with its file and id named — never silently skipped.
 */
export function loadScenarios(dir: string): Scenario[] {
  const scenarios: Scenario[] = [];
  for (const file of listJsonFiles(dir)) {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    const items = Array.isArray(parsed) ? parsed : [parsed];
    for (const item of items) {
      const result = ScenarioSchema.safeParse(item);
      if (!result.success) {
        const details = result.error.issues.map((issue) => issue.path.join(".") || "(root)").join(", ");
        throw new Error(`quality: invalid scenario in ${file} (${details}) — ${result.error.issues[0]?.message ?? "unknown issue"}`);
      }
      scenarios.push(result.data);
    }
  }
  return scenarios.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
