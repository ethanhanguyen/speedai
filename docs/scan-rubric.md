# The Ground Truth Review rubric — published

This document describes exactly how a scan turns answers into numbers. It is
generated from the same source the app runs: the Zod schemas and scoring rules
in [`packages/scan-rubric`](../packages/scan-rubric). If this page and the code
disagree, the code is wrong — file an issue.

The scan asks for **structure only**: counts, minutes, states. No uploads, no
documents, no names. Identical answers always produce an identical document —
scoring is deterministic code, not a model.

## Stage 1 — triage (six questions)

| Question | Answers |
|---|---|
| Industry | legal · accounting · insurance · healthcare-admin · property · logistics · other |
| Workflow name | free text (one line) |
| Weekly staff hours (rough) | number |
| Consequence of an output | advisory · binding |
| Written rules | none · partial · most |
| Authority over judgment calls | human-always · human-exceptions · rules-decide |

**Fit score (0–100).** Written rules carry half the signal (`none`=0, `partial`=10,
`most`=20 points), authority adds 20/10/0 (rules-decide/human-exceptions/human-always),
consequence adds 15/5 (advisory/binding), weekly hours add 15/8/3 (≥20 / ≥5 / else).

**Verdicts.**
- `not-yet` — binding decisions + no written rules + human-always authority, or fit score < 40.
- `partial` — fit score 40–64.
- `fit` — fit score ≥ 65.

A `not-yet` verdict is a real result, not a rejection: it says the preconditions
for *responsible* automation are missing, and names which.

## Stage 2 — workflow deep-dive (up to three workflows, nine questions each)

| Question | Answers |
|---|---|
| Trigger | free text |
| Steps a person performs | integer 1–100 |
| Cases per week | integer |
| Minutes per case | 1–600 |
| Error cost of a wrong output | low · moderate · severe |
| Rules writable (this workflow) | none · partial · most |
| System of record | free text |
| How errors get caught | never-caught · caught-late · caught-by-client · caught-in-review |
| Reversibility of a wrong output | easily · with-effort · never |

## Defensibility Score — five dimensions, 0–4 each (total 0–20)

| Dimension | Derivation |
|---|---|
| Traceability | `most`=4 · `partial`=2 · `none`=0 written rules, ×0 if no system of record |
| Gate coverage | average of rules state and a step-count gate (≤5 steps=4, ≤10=3, ≤20=2, more=1) |
| Error detection | caught-in-review=4 · caught-late=2 · caught-by-client=1 · never-caught=0 |
| Containment | the weaker of error cost (low=4, moderate=2, severe=0) and reversibility |
| Reversibility | easily=4 · with-effort=2 · never=0 |

**Caps, stated:** `automate-pilot` needs ≥ 16/20. `pilot-with-gates` is 10–15.
Below 10 → `keep-human`; no pilot is recommended until the rules exist.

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

## Baseline measurement taxonomy (pinned — shared with pilot measurement)

| Metric | Unit | Collection |
|---|---|---|
| `hours_returned` | hours/week | instrumented |
| `error_rate` | % of outputs | instrumented |
| `cycle_time` | hours (median) | instrumented |
| `touch_count` | people per case | instrumented |
| `rework_count` | cases per week | instrumented |

Scan data flows into pilot measurement untouched because both use this taxonomy.
