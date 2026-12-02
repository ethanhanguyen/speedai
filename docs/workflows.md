# Workflows — packs and their quality harnesses

*Speed AI · design doc 4/5*

Workflow packs are the vertical layer: productized agent workflows built on the SDK, each shipping
with its own **quality harness** — seeded synthetic scenarios, deterministic graders, cost capture.
Packs are what agencies customize and resell; the harness is what makes the customization safe.

## The reference app: `apps/inbox`

A complete, deployable **inbox manager for a business** — built entirely on the SDK, no shortcuts.
It is the proof of the whole story and the template for client projects.

- **Workflow:** inbound email → classify (action-needed / FYI / noise / urgent) → draft replies →
  execute approved actions → daily progress digest to the owner
- **Approval-gated:** nothing is *sent* without owner sign-off (email or Slack); internal
  categorization runs autonomously
- **Owner console in action:** simple mode shows today's processed count, items awaiting approval,
  sampled quality, monthly spend; power mode shows the full machinery behind every number
- **Why inbox is the reference app:** universal (every business has one), high-frequency, safe
  simulation surface, and the clearest approval-gate story

## Pack: `workflows/dealflow` — VC deal-flow triage

**Workflow:** inbound decks, cold emails, warm intros → thesis-fit classification → scoring →
triage decision (pass / learn-more / partner-review) → partner-ready one-pager draft. Outbound
contact is approval-gated.

- **Scenario harness:** synthetic company decks (PDF), email threads, fund thesis configs with
  planted traps — near-miss decks (right sector, wrong stage), missing data (agent must ask, not
  invent), email-vs-deck inconsistencies
- **Graded outputs:** triage decision, structured memo, thesis-fit score
- **Scale:** 80 scenarios at pack release
- **Agency angle:** every fund and corporate-dev team variant is a config change, not a rebuild

## Pack: `workflows/contracts` — legal first-pass review

**Workflow:** NDAs and commercial contracts → clause flags → markup suggestions → routed through
the approval gate. Nothing leaves draft state without attorney/owner sign-off.

- **Scenario harness:** contracts generated from clause libraries with planted issues at three
  severity tiers (fatal / material / minor)
- **Graded outputs:** flag precision/recall by tier, markup quality (rubric tier), Protection
  checks (every consequential action shows a completed approval record)
- **Scale:** 60 contracts × 3 tiers at pack release
- **Agency angle:** legal-tech is the deepest approval-culture market — the gate is the feature

## Quality harness anatomy (shared by all packs)

Every pack ships:

1. **Scenario generator** — deterministic from seed; synthetic data, disclosed as synthetic
2. **Ground truth + graders** — G/P/P checks; deterministic primary, pinned LLM judge for rubric tiers
3. **Cost capture** — every scenario run reports score, cost, latency
4. **CI integration** — the harness runs on every PR of a pack and every deploy of a workspace
5. **Known-limitations doc** — what simulation can't capture (negotiation dynamics, real inbox noise, live system drift)

## How harnesses are used in production

The same graders run in three modes via `quality/`:

| Mode | When | Purpose |
|---|---|---|
| Full harness | dev + CI + deploy | Regressions caught before the client sees them |
| Live sampling | continuously in production | Real-world quality visible to builder and owner |
| Drift watch | trendline evaluation | Alerts when accuracy or cost moves |

That is the point of the harness: not a public scoreboard, but the reason an owner can be shown
"97% correctly handled this month" and believe it.
