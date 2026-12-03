# workflows/dealflow — VC deal-flow triage pack (M5a)

Inbound decks, cold emails, and warm intros → thesis-fit classification → scoring →
triage decision (**pass / learn-more / partner-review**) → partner-ready one-pager
draft. **Outbound contact to founders is approval-gated** — nothing is sent without a
human decision. Built entirely on the SDK (`@speedai/runtime`, `config`, `quality`,
`approval`, `artifacts`) with zero SDK modification — the pack is the proof the graph
seam (M3.5) holds for a real client process.

## What it does

The `dealflow-triage` workflow, as a v2 step graph:

1. `load-lead` — the lead email from the configured deal source
2. `store-deck` — attachments content-addressed through the artifact store (fan-out)
3. `extract-deck` — PDF/docx text-layer extraction through the artifacts pipeline (fan-out)
4. `detect-missing` — required deck fields missing from BOTH deck and email
5. `route-missing` → `ask-owner` (askHuman) — missing data is **asked for, never
   invented**; the owner's typed answer is audited and merges into the record
6. `classify-fit` — in-thesis / near-miss (right sector, wrong stage) / out-of-thesis,
   plus the deck-vs-email raise inconsistency check
7. `route-fit` → `score` — deterministic weighted facets (sector, stage, check size,
   traction, source), normalized on a 0–100 scale
8. `decide` + `route-decision` — pass / learn-more / partner-review by configured bands;
   pass leaves the graph (no memo, no outreach)
9. `draft-memo` — the partner one-pager: deterministic facts + a model-drafted narrative
   (mock in CI, a provider in dev — the narrative never touches the decision)
10. `outreach` — learn-more / partner-review send an outbound email **through the
    approval gateway** (`send-outreach`, riskLevel consequential)

A `dealflow-baseline` workflow (the deliberately naive agent: email-only, ignores
stage, never asks, never cross-checks) exists only as the harness's trap foil.

## Customizing (the agency angle)

Every knob lives in the typed config slice `settings.workflow["dealflow"]`
(`src/config.ts`) — **a fund variant is a config change, not a rebuild**:

- `thesis.sectors` / `thesis.stages` / `thesis.checkSizeMinUsd..MaxUsd` / `nearFactor`
- `weights` (the five scoring facets) and `decisionThresholds` (the pass / learn-more /
  partner-review bands)
- `tractionMarkers`, `introMarkers`, `requiredDeckFields`, `raisePatterns`,
  `inconsistencyTolerancePercent`
- `outreachDecisions` + outreach subjects/bodies, `nextStepFor` memo text
- `llmMemoDraft` (the narrative step; the deterministic spine never depends on it)

Config precedence is the documented chain: package defaults → deployment env
(secrets/DSNs only) → workspace override → workflow override.

## Quality harness

80 seeded scenarios, deterministic from fixed templates — no randomness
(`src/scenarios.ts`), ground truth computed by the SAME rules the pack runs
(`src/rules.ts`). Planted traps:

- **near-miss** — right sector, wrong stage (12)
- **missing data** — a required field absent; the run must ASK, an inventing agent
  fails (8)
- **deck-vs-email inconsistency** — raise amounts that disagree beyond tolerance (6)
- plus clean in-thesis (20), out-of-thesis (12), check-size edges (10), email-only (8),
  pass-margin boundaries (4)

Graders are deterministic G/P/P checks from the audit log (`src/graders.ts`) — the
pack adds conditional graders because a branched graph legitimately skips steps:
decision, verdict, score, inconsistency flag, trajectory, missing-data-ask (asks
exactly when data is missing), memo-present (exactly when the decision needs one),
deck extraction, and outreach executed/with approval.

```sh
pnpm harness:dealflow                 # 80 scenarios, gate on accuracy + cost
pnpm harness:dealflow -- --policy cost-capped
pnpm harness:dealflow -- --compare    # two routing policies, side by side
pnpm harness:dealflow -- --baseline   # the naive agent failing the traps (evidence)
```

The harness runs at zero external API cost (priced mock models, deterministic
graders) and gates CI (`.github/workflows/ci.yml`, `harness-dealflow` job).

## Known limitations (disclosed)

- Scenarios are synthetic: deck text is generated, not real fundraising noise; the
  inconsistency trap covers the raise amount, not arbitrary contradictions.
- The traction/source facets are substring markers from config — a real deployment
  tunes the marker lists; nothing semantic is hardcoded.
- The memo narrative is the only model-touched output; grading never depends on it.
