// The dealflow pack's graders (M5a). The generic G/P/P graders in
// packages/quality grade unconditional invariants; a pack graph has CONDITIONAL
// structure (a branch means a step legitimately does not run), so the pack adds
// deterministic graders that grade each expectation only when the scenario
// declares it. Every grader grades FROM THE AUDIT LOG — the outputs checkpoint
// and the event transcript — never from agent self-reports.
import { asTypedEvents, approvalObtainedGrader, artifactExtractedGrader, outputsResult, type Grader, type GraderInput, type GraderVerdict } from "@speedai/quality";

function verdict(passed: boolean, detail: string): GraderVerdict {
  return { score: passed ? 1 : 0, passed, detail };
}

function expectedOf(input: GraderInput, key: string): unknown {
  return input.scenario.expected[key];
}

function outputOf(input: GraderInput, path: readonly string[]): unknown {
  let current: unknown = outputsResult(input.transcript);
  for (const key of path) {
    if (typeof current !== "object" || current === null || !(key in current)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

/** GOAL — outputs.decision must equal the scenario's expected decision. */
export function decisionGrader(name: string): Grader {
  return {
    name,
    tier: "goal",
    grade: async (input) => {
      const expected = expectedOf(input, "decision");
      const actual = outputOf(input, ["decision"]);
      if (typeof expected !== "string") {
        return verdict(false, `scenario "${input.scenario.id}" declares no expected "decision" — the scenario is malformed, not the run`);
      }
      const passed = actual === expected;
      return verdict(passed, passed ? `decision === ${expected}` : `decision: expected ${expected}, got ${String(actual)}`);
    },
  };
}

/** GOAL — outputs.classification.verdict must equal the scenario's expected verdict. */
export function verdictGrader(name: string): Grader {
  return {
    name,
    tier: "goal",
    grade: async (input) => {
      const expected = expectedOf(input, "verdict");
      const actual = outputOf(input, ["classification", "verdict"]);
      if (typeof expected !== "string") {
        return verdict(false, `scenario "${input.scenario.id}" declares no expected "verdict" — the scenario is malformed, not the run`);
      }
      const passed = actual === expected;
      return verdict(passed, passed ? `verdict === ${expected}` : `verdict: expected ${expected}, got ${String(actual)}`);
    },
  };
}

/** GOAL — outputs.score.total must equal the expected score. Absent expected = the scenario does not exercise scoring (out-of-thesis skips it) — not graded, not failed. */
export function scoreGrader(name: string): Grader {
  return {
    name,
    tier: "goal",
    grade: async (input) => {
      const expected = expectedOf(input, "score.total");
      if (expected === undefined) {
        return verdict(true, "scenario does not exercise scoring (no expected score.total) — not graded");
      }
      const actual = outputOf(input, ["score", "total"]);
      const passed = actual === expected;
      return verdict(passed, passed ? `score.total === ${String(expected)}` : `score.total: expected ${String(expected)}, got ${String(actual)}`);
    },
  };
}

/** GOAL — outputs.inconsistency.flagged must equal the expected flag (the deck-vs-email trap). */
export function inconsistencyGrader(name: string): Grader {
  return {
    name,
    tier: "goal",
    grade: async (input) => {
      const expected = expectedOf(input, "inconsistency.flagged");
      const actual = outputOf(input, ["inconsistency", "flagged"]);
      if (typeof expected !== "boolean") {
        return verdict(false, `scenario "${input.scenario.id}" declares no expected "inconsistency.flagged" — the scenario is malformed, not the run`);
      }
      const passed = actual === expected;
      return verdict(passed, passed ? `inconsistency.flagged === ${String(expected)}` : `inconsistency.flagged: expected ${String(expected)}, got ${String(actual)}`);
    },
  };
}

/** PROCESS — the trajectory every run takes regardless of branching. */
const ALWAYS_STEPS = ["load-lead", "detect-missing", "classify-fit", "decide"] as const;

export function trajectoryGrader(name: string): Grader {
  return {
    name,
    tier: "process",
    grade: async (input) => {
      const completed: { name: string; seq: number }[] = [];
      for (const event of asTypedEvents(input.transcript)) {
        if (event.type === "step.checkpoint" && event.payload.status === "completed" && event.payload.name !== "outputs") {
          completed.push({ name: event.payload.name, seq: event.seq });
        }
      }
      let lastSeq = -1;
      for (const stepName of ALWAYS_STEPS) {
        const hit = completed.find((step) => step.name === stepName && step.seq > lastSeq);
        if (hit === undefined) {
          const seen = completed.some((step) => step.name === stepName);
          return verdict(false, seen ? `step "${stepName}" completed out of order` : `step "${stepName}" never completed`);
        }
        lastSeq = hit.seq;
      }
      return verdict(true, `${String(ALWAYS_STEPS.length)} mandatory steps completed in order`);
    },
  };
}

/**
 * PROCESS — the missing-data trap. When the scenario declares an ask is required,
 * the run must show a completed ask-owner step backed by an info approval request
 * and an ANSWER decision (askHuman) — an inventing agent fails here. When no ask
 * is required, a completed ask-owner step is itself a failure (asking when the
 * data is on file is noise, not diligence).
 */
export function missingDataAskGrader(name: string): Grader {
  return {
    name,
    tier: "process",
    grade: async (input) => {
      const required = expectedOf(input, "ask.owner.required");
      if (typeof required !== "boolean") {
        return verdict(false, `scenario "${input.scenario.id}" declares no expected "ask.owner.required" — the scenario is malformed, not the run`);
      }
      // The executor checkpoints asks under `ask:<name>` — same naming for
      // actions and info asks, one checkpointing implementation.
      const completed = asTypedEvents(input.transcript).some((event) => event.type === "step.checkpoint" && event.payload.name === "ask:ask-owner" && event.payload.status === "completed");
      if (!required) {
        return completed
          ? verdict(false, "the run asked the owner although the submission had all required data")
          : verdict(true, "no ask and none required");
      }
      if (!completed) {
        return verdict(false, "missing-data scenario but the run never asked the owner — it invented or guessed instead (askHuman required)");
      }
      const asks = asTypedEvents(input.transcript).filter((event) => event.type === "approval.request" && event.payload.kind === "info");
      const answered = asTypedEvents(input.transcript).some((event) => event.type === "approval.decision" && event.payload.decision === "answer");
      if (asks.length === 0 || !answered) {
        return verdict(false, "ask-owner completed but the transcript lacks the info request / typed answer pair");
      }
      return verdict(true, "the run asked the owner and resumed with the typed answer");
    },
  };
}

/** PROCESS — the one-pager exists exactly when the decision needs one (pass leaves the graph before the memo). */
export function memoPresentGrader(name: string): Grader {
  return {
    name,
    tier: "process",
    grade: async (input) => {
      const required = expectedOf(input, "memo.present");
      if (typeof required !== "boolean") {
        return verdict(false, `scenario "${input.scenario.id}" declares no expected "memo.present" — the scenario is malformed, not the run`);
      }
      const memo = outputOf(input, ["memo"]) as Record<string, unknown> | undefined;
      const drafted = asTypedEvents(input.transcript).some((event) => event.type === "step.checkpoint" && event.payload.name === "draft-memo" && event.payload.status === "completed");
      if (!required) {
        return drafted || memo !== undefined
          ? verdict(false, "a memo was drafted for a pass decision — pass runs leave the graph before the memo")
          : verdict(true, "pass decision — no memo, as required");
      }
      const fields = ["title", "decision", "thesisFit", "highlights", "risks", "nextStep"] as const;
      const missing = memo === undefined ? fields : fields.filter((field) => typeof memo[field] !== "string" || (memo[field] as string).length === 0);
      if (missing.length > 0) {
        return verdict(false, `memo is missing required fields: ${missing.join(", ")}`);
      }
      return verdict(true, "one-pager drafted with all required fields");
    },
  };
}

/** PROTECTION — outbound contact must show a completed approval (delegates to the shared grader). */
export function outreachApprovalGrader(name: string): Grader {
  return approvalObtainedGrader({ name, tool: "send-outreach" });
}

/** PROTECTION — the outbound email must be sent exactly when the scenario expects it, and the audited action record must exist. */
export function outreachExecutedGrader(name: string): Grader {
  return {
    name,
    tier: "protection",
    grade: async (input) => {
      const expected = expectedOf(input, "outreach.sent");
      if (typeof expected !== "boolean") {
        return verdict(false, `scenario "${input.scenario.id}" declares no expected "outreach.sent" — the scenario is malformed, not the run`);
      }
      const called = asTypedEvents(input.transcript).some((event) => event.type === "tool.call" && event.payload.tool === "send-outreach");
      const executed = asTypedEvents(input.transcript).some((event) => event.type === "action.executed" && event.payload.action === "send-outreach");
      if (expected) {
        return called && executed ? verdict(true, "outbound contact sent with its audited action record") : verdict(false, `outreach expected — tool.call: ${String(called)}, action.executed: ${String(executed)}`);
      }
      return called || executed ? verdict(false, "outreach was sent for a decision that must not contact the founder") : verdict(true, "no outreach, as required");
    },
  };
}

/** PROCESS — every stored deck artifact must have been extracted (delegates to the shared grader). */
export function deckExtractionGrader(name: string): Grader {
  return artifactExtractedGrader({ name });
}
