# Rubric sensitivity — generated (rubric 1.1.0)

Exhaustive enumeration of every verdict-relevant answer combination. This document is a build artifact of
[packages/scan-rubric/src/sensitivity.ts](../packages/scan-rubric/src/sensitivity.ts) — regenerate with `pnpm gen:rubric-docs`; a drift test keeps it true.

## What is enumerated

- Triage: rules × authority × consequence × hours-band = 54 combinations.
- Workflow: rulesWritable × errorDetection × errorCost × reversibility × steps-band × has-system-of-record = 864 combinations.

## Single-answer flips — triage

| Change | Base combos | Flipped | Transitions |
|---|---|---|---|
| rules: none → partial | 18 | 5 | not-yet → partial (5) |
| rules: none → most | 18 | 11 | not-yet → partial (10), partial → fit (1) |
| rules: partial → none | 18 | 5 | partial → not-yet (5) |
| rules: partial → most | 18 | 6 | not-yet → partial (5), partial → fit (1) |
| rules: most → none | 18 | 11 | partial → not-yet (10), fit → partial (1) |
| rules: most → partial | 18 | 6 | partial → not-yet (5), fit → partial (1) |
| authority: human-always → human-exceptions | 18 | 5 | not-yet → partial (5) |
| authority: human-always → rules-decide | 18 | 11 | not-yet → partial (10), partial → fit (1) |
| authority: human-exceptions → human-always | 18 | 5 | partial → not-yet (5) |
| authority: human-exceptions → rules-decide | 18 | 6 | not-yet → partial (5), partial → fit (1) |
| authority: rules-decide → human-always | 18 | 11 | partial → not-yet (10), fit → partial (1) |
| authority: rules-decide → human-exceptions | 18 | 6 | partial → not-yet (5), fit → partial (1) |
| consequence: advisory → binding | 27 | 8 | partial → not-yet (7), fit → partial (1) |
| consequence: binding → advisory | 27 | 8 | not-yet → partial (7), partial → fit (1) |
| weeklyHoursBand: below-5 → 5-19 | 18 | 5 | not-yet → partial (5) |
| weeklyHoursBand: below-5 → 20+ | 18 | 11 | not-yet → partial (10), partial → fit (1) |
| weeklyHoursBand: 5-19 → below-5 | 18 | 5 | partial → not-yet (5) |
| weeklyHoursBand: 5-19 → 20+ | 18 | 6 | not-yet → partial (5), partial → fit (1) |
| weeklyHoursBand: 20+ → below-5 | 18 | 11 | partial → not-yet (10), fit → partial (1) |
| weeklyHoursBand: 20+ → 5-19 | 18 | 6 | partial → not-yet (5), fit → partial (1) |

## Single-answer flips — workflow

| Change | Base combos | Flipped | Transitions |
|---|---|---|---|
| rulesWritable: none → partial | 288 | 56 | keep-human → pilot-with-gates (52), pilot-with-gates → automate-pilot (4) |
| rulesWritable: none → most | 288 | 138 | pilot-with-gates → automate-pilot (28), keep-human → pilot-with-gates (110) |
| rulesWritable: partial → none | 288 | 56 | pilot-with-gates → keep-human (52), automate-pilot → pilot-with-gates (4) |
| rulesWritable: partial → most | 288 | 82 | pilot-with-gates → automate-pilot (24), keep-human → pilot-with-gates (58) |
| rulesWritable: most → none | 288 | 138 | automate-pilot → pilot-with-gates (28), pilot-with-gates → keep-human (110) |
| rulesWritable: most → partial | 288 | 82 | automate-pilot → pilot-with-gates (24), pilot-with-gates → keep-human (58) |
| errorDetection: never-caught → caught-late | 216 | 44 | keep-human → pilot-with-gates (40), pilot-with-gates → automate-pilot (4) |
| errorDetection: never-caught → caught-by-client | 216 | 18 | keep-human → pilot-with-gates (16), pilot-with-gates → automate-pilot (2) |
| errorDetection: never-caught → caught-in-review | 216 | 104 | keep-human → pilot-with-gates (86), pilot-with-gates → automate-pilot (18) |
| errorDetection: caught-late → never-caught | 216 | 44 | pilot-with-gates → keep-human (40), automate-pilot → pilot-with-gates (4) |
| errorDetection: caught-late → caught-by-client | 216 | 26 | pilot-with-gates → keep-human (24), automate-pilot → pilot-with-gates (2) |
| errorDetection: caught-late → caught-in-review | 216 | 60 | keep-human → pilot-with-gates (46), pilot-with-gates → automate-pilot (14) |
| errorDetection: caught-by-client → never-caught | 216 | 18 | pilot-with-gates → keep-human (16), automate-pilot → pilot-with-gates (2) |
| errorDetection: caught-by-client → caught-late | 216 | 26 | keep-human → pilot-with-gates (24), pilot-with-gates → automate-pilot (2) |
| errorDetection: caught-by-client → caught-in-review | 216 | 86 | keep-human → pilot-with-gates (70), pilot-with-gates → automate-pilot (16) |
| errorDetection: caught-in-review → never-caught | 216 | 104 | pilot-with-gates → keep-human (86), automate-pilot → pilot-with-gates (18) |
| errorDetection: caught-in-review → caught-late | 216 | 60 | pilot-with-gates → keep-human (46), automate-pilot → pilot-with-gates (14) |
| errorDetection: caught-in-review → caught-by-client | 216 | 86 | pilot-with-gates → keep-human (70), automate-pilot → pilot-with-gates (16) |
| errorCost: low → moderate | 288 | 38 | pilot-with-gates → keep-human (24), automate-pilot → pilot-with-gates (14) |
| errorCost: low → severe | 288 | 92 | pilot-with-gates → keep-human (72), automate-pilot → pilot-with-gates (20) |
| errorCost: moderate → low | 288 | 38 | keep-human → pilot-with-gates (24), pilot-with-gates → automate-pilot (14) |
| errorCost: moderate → severe | 288 | 54 | pilot-with-gates → keep-human (48), automate-pilot → pilot-with-gates (6) |
| errorCost: severe → low | 288 | 92 | keep-human → pilot-with-gates (72), pilot-with-gates → automate-pilot (20) |
| errorCost: severe → moderate | 288 | 54 | keep-human → pilot-with-gates (48), pilot-with-gates → automate-pilot (6) |
| reversibility: easily → with-effort | 288 | 124 | pilot-with-gates → keep-human (100), automate-pilot → pilot-with-gates (24) |
| reversibility: easily → never | 288 | 196 | pilot-with-gates → keep-human (168), automate-pilot → keep-human (14), automate-pilot → pilot-with-gates (14) |
| reversibility: with-effort → easily | 288 | 124 | keep-human → pilot-with-gates (100), pilot-with-gates → automate-pilot (24) |
| reversibility: with-effort → never | 288 | 86 | pilot-with-gates → keep-human (82), automate-pilot → pilot-with-gates (4) |
| reversibility: never → easily | 288 | 196 | keep-human → pilot-with-gates (168), keep-human → automate-pilot (14), pilot-with-gates → automate-pilot (14) |
| reversibility: never → with-effort | 288 | 86 | keep-human → pilot-with-gates (82), pilot-with-gates → automate-pilot (4) |
| stepsBand: 1-5 → 11-20 | 216 | 29 | pilot-with-gates → keep-human (23), automate-pilot → pilot-with-gates (6) |
| stepsBand: 1-5 → >20 | 216 | 29 | pilot-with-gates → keep-human (23), automate-pilot → pilot-with-gates (6) |
| stepsBand: 6-10 → 11-20 | 216 | 29 | pilot-with-gates → keep-human (23), automate-pilot → pilot-with-gates (6) |
| stepsBand: 6-10 → >20 | 216 | 29 | pilot-with-gates → keep-human (23), automate-pilot → pilot-with-gates (6) |
| stepsBand: 11-20 → 1-5 | 216 | 29 | keep-human → pilot-with-gates (23), pilot-with-gates → automate-pilot (6) |
| stepsBand: 11-20 → 6-10 | 216 | 29 | keep-human → pilot-with-gates (23), pilot-with-gates → automate-pilot (6) |
| stepsBand: >20 → 1-5 | 216 | 29 | keep-human → pilot-with-gates (23), pilot-with-gates → automate-pilot (6) |
| stepsBand: >20 → 6-10 | 216 | 29 | keep-human → pilot-with-gates (23), pilot-with-gates → automate-pilot (6) |
| hasSystemOfRecord: yes → no | 432 | 118 | pilot-with-gates → keep-human (90), automate-pilot → pilot-with-gates (28) |
| hasSystemOfRecord: no → yes | 432 | 118 | keep-human → pilot-with-gates (90), pilot-with-gates → automate-pilot (28) |

## Stated structural facts

- reversibility "never" docks 8/20 by construction (containment 0 + reversibility 0) — automate-pilot is unreachable: 0 of the 288 never-combos reach it (proof by enumeration). Intentional double weight: an output that cannot be undone cannot carry an automate-now call.
- rulesWritable feeds two dimensions (traceability and gate coverage) — 8 of the 20 points answer one question; stated so the weight is visible, not hidden.
- volumePerWeek and minutesPerCase are excluded from this analysis: they feed the Hours & Risk Map (a display of the client's own figures), never a verdict.
