# The Ground Truth Review rubric — published

This document describes exactly how a scan turns answers into numbers. Generated
sections are build artifacts of the same source the app runs: the Zod schemas and
scoring rules in [`packages/scan-rubric`](../packages/scan-rubric). The code is the
source of truth — if this page and the code disagree, the page is stale; regenerate
with `pnpm gen:rubric-docs` (a drift test in the repo keeps them matched).

The scan asks for **structure only**: counts, minutes, states. No uploads, no
documents, no names. Identical answers always produce an identical document —
scoring is deterministic code, not a model.

<!-- BEGIN:generated:version -->
> Rubric version: 1.1.0 · the generated sections below are build artifacts of [packages/scan-rubric](../packages/scan-rubric) — if this page and the code disagree, the page is stale; regenerate with `pnpm gen:rubric-docs`.
<!-- END:generated:version -->

## Stage 1 — triage (six questions)

<!-- BEGIN:generated:stage1-questions -->
| Question | Answers |
|---|---|
| industry | legal · accounting · insurance · healthcare-admin · property · logistics · other |
| workflowName | free text (≤ 120 chars) |
| weeklyHours | number |
| consequence | advisory · binding |
| rules | none · partial · most |
| authority | human-always · human-exceptions · rules-decide |
<!-- END:generated:stage1-questions -->

<!-- BEGIN:generated:triage-scoring -->
**Fit score (0–100).** Written rules carry half the signal (none=0, partial=10, most=20 points), authority adds rules-decide=20, human-exceptions=10, human-always=0, consequence adds advisory=15, binding=5, weekly hours add 15 (≥ 20) / 8 (≥ 5) / 3 (else).

**Verdicts.**
- `not-yet` — binding decisions + no written rules + human-always authority, or fit score < 40.
- `partial` — fit score 40–64.
- `fit` — fit score ≥ 65.
<!-- END:generated:triage-scoring -->

A `not-yet` verdict is a real result, not a rejection: it says the preconditions
for *responsible* automation are missing, and names which.

## Stage 2 — workflow deep-dive (up to three workflows, nine questions each)

<!-- BEGIN:generated:stage2-questions -->
| Question | Answers |
|---|---|
| trigger | free text (≤ 500 chars) |
| steps | integer 1–100 |
| volumePerWeek | integer 0–100000 |
| minutesPerCase | integer 1–600 |
| errorCost | low · moderate · severe |
| rulesWritable | none · partial · most |
| systemOfRecord | free text (≤ 200 chars) |
| errorDetection | never-caught · caught-late · caught-by-client · caught-in-review |
| reversibility | easily · with-effort · never |
<!-- END:generated:stage2-questions -->

## Defensibility Score — five dimensions, 0–4 each (total 0–20)

<!-- BEGIN:generated:defensibility -->
| Dimension | Derivation |
|---|---|
| traceability | written rules none=0 · partial=2 · most=4, ×0 if no system of record |
| gateCoverage | average of rules state (none=0 · partial=2 · most=4) and steps (≤5=4 · ≤10=3 · ≤20=2, else 1) |
| errorDetection | never-caught=0 · caught-late=2 · caught-by-client=1 · caught-in-review=4 |
| containment | min(error cost low=4 · moderate=2 · severe=0, reversibility easily=4 · with-effort=2 · never=0) |
| reversibility | easily=4 · with-effort=2 · never=0 |

**Caps, stated:**
- `automate-pilot` needs ≥ 16/20. `pilot-with-gates` is 10–15.
Below 10 → `keep-human`; no pilot is recommended until the rules exist.
A go/no-go gate is named for every dimension scoring ≤ 2/4.
Review finding: a workflow implying more than 60 h/week of client-reported work is flagged to the reviewer, never silently corrected.
<!-- END:generated:defensibility -->

## The Decision Document

Four artifacts, then exclusions and the measurement taxonomy:

1. **Verdict** — triage outcome with fit score and reasons.
2. **Hours & Risk Map** — per workflow: cases/week × minutes/case = hours/week
   (annualized over a stated 48 weeks), plus a risk tier from defensibility.
   These are the client's own current-state figures — never projected savings.
3. **Defensibility Score** — every dimension with its 0–4 score and its stated
   derivation in prose.
4. **What-stays-human register** — named per workflow from the answers, plus
   final sign-off and exception handling.
5. **Go/no-go frame** — a call per workflow with named gates for every dimension
   scoring ≤ 2, and the caps above.

**Measured results** appear only when numbers have real, sourced measurements
(Phase E) — never before, never projected.

Every document also carries a **reconciliation** line: when the practice-level
triage verdict and the per-workflow calls disagree, the document says so in one
stated sentence instead of leaving the tension to the reader. The document is
stamped with the rubric version that produced it.

The full input space is enumerated in
[`docs/rubric-sensitivity.md`](./rubric-sensitivity.md) — which single answer
flips which verdict, exhaustively, is a published fact.

**Self-reported inputs, stated:** every number here derives from the client's own
answers; the document is as honest as they are. The human review pass exists
precisely because determinism guarantees consistency, not truth.

## Baseline measurement taxonomy (pinned — shared with pilot measurement)

<!-- BEGIN:generated:taxonomy -->
| Metric | Unit | Collection |
|---|---|---|
| `hours_returned` | hours/week | instrumented |
| `error_rate` | % of outputs | instrumented |
| `cycle_time` | hours (median) | instrumented |
| `touch_count` | people per case | instrumented |
| `rework_count` | cases per week | instrumented |

Annualized figures use a stated 48-week year.
<!-- END:generated:taxonomy -->

Scan data flows into pilot measurement untouched because both use this taxonomy.
