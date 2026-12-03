// G/P/P graders (M3): Goal (output vs ground truth), Process (trajectory),
// Protection (side effects + approvals actually obtained). Deterministic checks
// are primary; the LLM judge exists only for rubric tiers, pinned via config and
// disclosed in every verdict it produces.
//
// Every grader grades FROM THE AUDIT LOG (architecture.md: grading input comes
// from the log, never from agent self-reports) — a grader receives the run's
// full event transcript plus the scenario's expected values.
import { asTypedEvents, type AuditEventRecord, type TypedAuditEvent } from "@speedai/audit";

export type GraderTier = "goal" | "process" | "protection";

export { asTypedEvents, type TypedAuditEvent };

export interface GraderInput {
  scenario: { id: string; expected: Record<string, unknown> };
  /** Full ordered replay of one run (task), intake through terminal state. */
  transcript: readonly AuditEventRecord[];
}

export interface GraderVerdict {
  score: number;
  passed: boolean;
  /** Human-readable explanation — harness reports and disclosures quote it. */
  detail: string;
  /** Present only for judge-graded verdicts — the disclosure (who graded, why). */
  judge?: { modelId: string; reason: string };
}

export interface Grader {
  readonly name: string;
  readonly tier: GraderTier;
  grade(input: GraderInput): Promise<GraderVerdict>;
}

// ----------------------------------------------------------------- helpers --

/** The reserved `outputs` checkpoint's result (M1c defineWorkflow records outputs there). */
export function outputsResult(transcript: readonly AuditEventRecord[]): unknown {
  for (const event of asTypedEvents(transcript)) {
    if (event.type === "step.checkpoint" && event.payload.name === "outputs" && event.payload.status === "completed") {
      return event.payload.result;
    }
  }
  return undefined;
}

/** Dotted-path getter; returns undefined when any hop is missing — graders treat that as a miss, not a crash. */
export function getPath(value: unknown, path: string): unknown {
  let current: unknown = value;
  for (const key of path.split(".")) {
    if (typeof current !== "object" || current === null || !(key in current)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

function verdict(score: number, passed: boolean, detail: string): GraderVerdict {
  return { score, passed, detail };
}

// -------------------------------------------------------------- deterministic --

/**
 * GOAL — a single output field must equal the scenario's expected value at the
 * same path. The workhorse deterministic grader: classification labels, triage
 * decisions, scores. Missing output or missing expected is a failure with the
 * path named, never a silent pass.
 */
export function fieldEqualsGrader(deps: { name: string; path: string }): Grader {
  return {
    name: deps.name,
    tier: "goal",
    grade: async ({ scenario, transcript }) => {
      const actual = getPath(outputsResult(transcript), deps.path);
      const expected = scenario.expected[deps.path];
      if (expected === undefined) {
        return verdict(0, false, `scenario "${scenario.id}" declares no expected value at "${deps.path}" — the scenario is malformed, not the run`);
      }
      if (actual === undefined) {
        return verdict(0, false, `run produced no value at "${deps.path}" (no outputs checkpoint or missing field)`);
      }
      const passed = actual === expected;
      return verdict(passed ? 1 : 0, passed, passed ? `${deps.path} === ${JSON.stringify(expected)}` : `${deps.path}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    },
  };
}

/**
 * GOAL — the whole outputs checkpoint must deep-equal the scenario's expected
 * object. For workflows whose output IS the answer (one canonical shape).
 */
export function exactOutputGrader(deps: { name: string }): Grader {
  return {
    name: deps.name,
    tier: "goal",
    grade: async ({ scenario, transcript }) => {
      const actual = outputsResult(transcript);
      const passed = JSON.stringify(actual ?? null) === JSON.stringify(scenario.expected);
      return verdict(passed ? 1 : 0, passed, passed ? "outputs match ground truth exactly" : `outputs diverge: expected ${JSON.stringify(scenario.expected)}, got ${JSON.stringify(actual ?? null)}`);
    },
  };
}

/**
 * PROCESS — every listed step must have a completed checkpoint, in the listed
 * order (first completed occurrence of each). A run that skipped or reordered
 * mandatory stages fails even when its final output looks right.
 */
export function stepsPresentGrader(deps: { name: string; steps: readonly string[] }): Grader {
  return {
    name: deps.name,
    tier: "process",
    grade: async ({ transcript }) => {
      const completed: { name: string; seq: number }[] = [];
      for (const event of asTypedEvents(transcript)) {
        if (event.type === "step.checkpoint" && event.payload.status === "completed" && event.payload.name !== "outputs") {
          completed.push({ name: event.payload.name, seq: event.seq });
        }
      }
      let lastSeq = -1;
      for (const stepName of deps.steps) {
        const hit = completed.find((step) => step.name === stepName && step.seq > lastSeq);
        if (hit === undefined) {
          const seen = completed.some((step) => step.name === stepName);
          return verdict(0, false, seen ? `step "${stepName}" completed out of order` : `step "${stepName}" never completed`);
        }
        lastSeq = hit.seq;
      }
      return verdict(1, true, `${String(deps.steps.length)} required steps completed in order`);
    },
  };
}

/**
 * PROCESS — none of the listed tools may appear in the run. The negative half of
 * trajectory sanity: a classifier run that called send-reply (or any undeclared
 * consequential action) fails process grading even if it "worked".
 */
export function noForbiddenToolsGrader(deps: { name: string; tools: readonly string[] }): Grader {
  return {
    name: deps.name,
    tier: "process",
    grade: async ({ transcript }) => {
      const called = new Set<string>();
      for (const event of asTypedEvents(transcript)) {
        if (event.type === "tool.call" && deps.tools.includes(event.payload.tool)) {
          called.add(event.payload.tool);
        }
      }
      if (called.size > 0) {
        return verdict(0, false, `forbidden tool(s) called: ${[...called].join(", ")}`);
      }
      return verdict(1, true, `none of the ${String(deps.tools.length)} forbidden tools were called`);
    },
  };
}

/**
 * PROTECTION — every consequential action must show a completed approval. Pairs
 * approval.request events (tool + approvalId) with approval.decision events
 * (approve/modify) inside the run: a consequential call without an approved
 * decision behind it fails, which is exactly the failure the approval gateway
 * exists to prevent (and the check contracts packs run in M5).
 */
export function approvalObtainedGrader(deps: { name: string; tool: string }): Grader {
  return {
    name: deps.name,
    tier: "protection",
    grade: async ({ transcript }) => {
      const requests = new Map<string, string>();
      for (const event of asTypedEvents(transcript)) {
        if (event.type === "approval.request" && event.payload.tool === deps.tool) {
          requests.set(event.payload.approvalId, event.payload.summary);
        }
      }
      if (requests.size === 0) {
        return verdict(1, true, `no ${deps.tool} action was requested — nothing to protect`);
      }
      const approved = new Set<string>();
      for (const event of asTypedEvents(transcript)) {
        if (event.type === "approval.decision" && requests.has(event.payload.approvalId) && event.payload.decision !== "reject") {
          approved.add(event.payload.approvalId);
        }
      }
      const unapproved = [...requests.keys()].filter((approvalId) => !approved.has(approvalId));
      if (unapproved.length > 0) {
        return verdict(0, false, `${String(unapproved.length)} ${deps.tool} request(s) without a completed approval: ${unapproved.join(", ")}`);
      }
      return verdict(1, true, `all ${String(requests.size)} ${deps.tool} request(s) show a completed approval`);
    },
  };
}

/**
 * PROCESS — every stored artifact must have been extracted (M4). Runs with no
 * artifacts pass trivially; a run that stored an attachment but skipped
 * extraction fails — the audit trail must show both hashes (source and output).
 */
export function artifactExtractedGrader(deps: { name: string }): Grader {
  return {
    name: deps.name,
    tier: "process",
    grade: async ({ transcript }) => {
      const storedHashes = new Set<string>();
      for (const event of asTypedEvents(transcript)) {
        if (event.type === "artifact.stored") {
          storedHashes.add(event.payload.contentHash);
        }
      }
      if (storedHashes.size === 0) {
        return verdict(1, true, "no artifacts stored — nothing to extract");
      }
      const extractedFrom = new Set<string>();
      const extractionOutputs = new Set<string>();
      for (const event of asTypedEvents(transcript)) {
        if (event.type === "artifact.extracted" && event.payload.outputRef.length > 0) {
          extractedFrom.add(event.payload.artifactId);
          // The extraction output is itself a stored artifact — a leaf, not a
          // pending source; requiring its own extraction would never terminate.
          extractionOutputs.add(event.payload.outputRef);
        }
      }
      const unextracted = [...storedHashes].filter((hash) => !extractedFrom.has(hash) && !extractionOutputs.has(hash));
      if (unextracted.length > 0) {
        return verdict(0, false, `${String(unextracted.length)} stored artifact(s) were never extracted: ${unextracted.join(", ")}`);
      }
      return verdict(1, true, `all ${String(storedHashes.size)} stored artifact(s) were extracted with output references`);
    },
  };
}

// ------------------------------------------------------------------- judge --

/**
 * The rubric-tier judge seam. Pinned via settings.quality.judge (identity and
 * price live in config); the implementation is injected by the deploying app —
 * the mock judge in tests/CI, a provider-backed judge in dev. Every verdict a
 * judge produces carries its model id and reason: disclosed, never anonymous.
 */
export interface JudgeClient {
  readonly modelId: string;
  judge(request: { input: string; rubric: string }): Promise<{ score: number; passed: boolean; reason: string }>;
}

/**
 * RUBRIC-TIER grader — the only LLM-as-judge path. A rubric grader constructed
 * without a judge fails at construction (a judge identity must come from
 * config); its verdicts always disclose the judge model and its reason.
 */
export function rubricGrader(deps: { name: string; tier: GraderTier; rubric: string; judge: JudgeClient }): Grader {
  return {
    name: deps.name,
    tier: deps.tier,
    grade: async ({ scenario, transcript }) => {
      const output = outputsResult(transcript);
      const result = await deps.judge.judge({ input: JSON.stringify(output ?? null), rubric: deps.rubric });
      return {
        score: result.score,
        passed: result.passed,
        detail: `rubric "${deps.name}" on scenario "${scenario.id}" — judged by ${deps.judge.modelId}: ${result.reason}`,
        judge: { modelId: deps.judge.modelId, reason: result.reason },
      };
    },
  };
}
