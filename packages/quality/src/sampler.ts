// Live sampling scheduler (M3): score a config-driven sample of production runs
// against the same graders the harness uses — accuracy visible to builder AND
// owner, not a dev-time ritual. Sampling is deterministic (FNV-1a over the run
// id, never Math.random) so a re-run of the same window samples the same runs,
// and "min per window regardless of rate" is honored by topping up from the log.
//
// Goal graders need ground truth; production runs have none. The sampler runs
// the workflow's process + protection graders per sampled run — trajectory and
// protection are scoreable live; goal scoring stays harness-side. Declared here
// so the contract is explicit, not discovered by surprise.
import { appendEvents, readEvents, type AuditEventRecord } from "@speedai/audit";
import { parseDurationMs, type Logger, type Settings } from "@speedai/config";
import type { Sql } from "postgres";
import { asTypedEvents, type Grader, type GraderVerdict } from "./graders.ts";
import { evalVerdictEvent } from "./harness.ts";

export interface SamplingSpec {
  /** Fraction of completed runs sampled (0..1). */
  rate: number;
  /** Minimum runs sampled per window regardless of rate. */
  min: number;
  /** Window length (duration string, e.g. "24h"). */
  window: string;
}

export interface SampledWorkflow {
  name: string;
  sampling: SamplingSpec;
  /** Process + protection graders — the live-scoreable subset. */
  graders: readonly Grader[];
}

export interface LiveSamplerDeps {
  settings: Settings;
  sql: Sql;
  log: Logger;
  workspaceId: string;
  workflows: readonly SampledWorkflow[];
}

export interface SamplingPassResult {
  workflow: string;
  sampled: number;
  passed: number;
  failed: number;
  /** Runs skipped because the scan cap truncated the window — observable, never silent. */
  truncated: boolean;
}

// FNV-1a 32-bit constants — the hash that makes sampling deterministic per run id.
const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;
const UINT32_SPAN = 0x1_0000_0000;

/** FNV-1a (32-bit) — deterministic sampling decision per run id. */
function sampleUnit(runKey: string): number {
  let hash = FNV_OFFSET_BASIS;
  for (let index = 0; index < runKey.length; index++) {
    hash ^= runKey.charCodeAt(index);
    hash = Math.imul(hash, FNV_PRIME);
  }
  return (hash >>> 0) / UINT32_SPAN;
}

/**
 * One sampling pass over every configured workflow. Events are read keyset-paged
 * up to settings.quality.maxScanEvents; a truncated scan is reported in the
 * result and logged — sampling coverage is never silently partial.
 */
export async function runSamplingPass(deps: LiveSamplerDeps): Promise<SamplingPassResult[]> {
  const results: SamplingPassResult[] = [];
  for (const workflow of deps.workflows) {
    results.push(await sampleWorkflow(deps, workflow));
  }
  return results;
}

async function sampleWorkflow(deps: LiveSamplerDeps, workflow: SampledWorkflow): Promise<SamplingPassResult> {
  const windowMs = parseDurationMs(workflow.sampling.window);
  const windowStart = new Date(Date.now() - windowMs).toISOString();
  const { events, truncated } = await scanWindow(deps, windowStart);

  // Workflow attribution comes from task.intake (which now carries the workflow
  // name) — the log alone answers "which workflow ran here".
  const workflowTasks = new Set<string>();
  for (const event of asTypedEvents(events)) {
    if (event.type === "task.intake" && event.payload.workflow === workflow.name && event.taskId !== null) {
      workflowTasks.add(event.taskId);
    }
  }
  const completed = new Set<string>();
  for (const event of asTypedEvents(events)) {
    if (event.type === "task.state" && event.payload.to === "completed" && event.taskId !== null && workflowTasks.has(event.taskId)) {
      completed.add(event.taskId);
    }
  }
  const alreadySampled = new Set<string>();
  for (const event of asTypedEvents(events)) {
    if (event.type === "eval.verdict" && event.taskId !== null && workflowTasks.has(event.taskId)) {
      alreadySampled.add(event.taskId);
    }
  }

  const candidates = [...completed].filter((taskId) => !alreadySampled.has(taskId));
  const picked = candidates.filter((taskId) => sampleUnit(taskId) < workflow.sampling.rate);
  // Top up to the configured minimum per window — rate alone can starve small
  // workspaces of quality signal.
  for (const taskId of candidates) {
    if (picked.length >= workflow.sampling.min) {
      break;
    }
    if (!picked.includes(taskId)) {
      picked.push(taskId);
    }
  }

  let passed = 0;
  let failed = 0;
  for (const taskId of picked) {
    const transcript = await replayTask(deps, taskId);
    for (const grader of workflow.graders) {
      const verdict: GraderVerdict = await grader.grade({ scenario: { id: `live:${taskId}`, expected: {} }, transcript });
      await appendEvents(deps.sql, [evalVerdictEvent({ workspaceId: deps.workspaceId, taskId, grader: grader.name, verdict, scenarioId: null })], {
        batchSize: deps.settings.audit.insertBatchSize,
      });
      if (verdict.passed) {
        passed += 1;
      } else {
        failed += 1;
      }
      deps.log.info({ workflow: workflow.name, taskId, grader: grader.name, passed: verdict.passed, score: verdict.score }, "live sample graded");
    }
  }
  if (truncated) {
    deps.log.warn({ workflow: workflow.name, scanned: events.length }, "live sampling: scan cap reached before the window was fully read — coverage is partial this pass");
  }
  deps.log.info({ workflow: workflow.name, sampled: picked.length, passed, failed, truncated }, "live sampling pass complete");
  return { workflow: workflow.name, sampled: picked.length, passed, failed, truncated };
}

async function scanWindow(deps: LiveSamplerDeps, windowStart: string): Promise<{ events: AuditEventRecord[]; truncated: boolean }> {
  const types = ["task.intake", "task.state", "eval.verdict"] as const;
  const events: AuditEventRecord[] = [];
  let afterSeq: number | undefined;
  for (;;) {
    const page = await readEvents(deps.sql, {
      workspaceId: deps.workspaceId,
      types: [...types],
      limit: deps.settings.audit.replayPageSize,
      afterSeq,
    });
    for (const event of page.events) {
      if (event.occurredAt >= windowStart) {
        events.push(event);
      }
    }
    const capReached = events.length >= deps.settings.quality.maxScanEvents;
    if (capReached) {
      return { events: events.slice(0, deps.settings.quality.maxScanEvents), truncated: true };
    }
    if (page.nextSeq === null) {
      return { events, truncated: false };
    }
    afterSeq = page.nextSeq;
  }
}

async function replayTask(deps: LiveSamplerDeps, taskId: string): Promise<AuditEventRecord[]> {
  const events: AuditEventRecord[] = [];
  let afterSeq: number | undefined;
  for (;;) {
    const page = await readEvents(deps.sql, {
      workspaceId: deps.workspaceId,
      taskId,
      limit: deps.settings.audit.replayPageSize,
      afterSeq,
    });
    events.push(...page.events);
    if (page.nextSeq === null) {
      return events;
    }
    afterSeq = page.nextSeq;
  }
}
