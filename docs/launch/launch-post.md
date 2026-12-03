# The 80% of every agent project nobody writes twice

*Launch post · M6 · every claim traces to `docs/launch/claims.md`; numbers are
reproducible by running the linked commands in this repo.*

## The 80% problem

Frameworks have solved the loop. Pick any of them and you have a working agent
in an afternoon. Then a real business asks real questions, and the framework
goes silent:

- *"Is it actually running right now?"* — no run history, no queue, no progress surface.
- *"Why did it send that email?"* — no audit trail a non-engineer can read or an auditor can export.
- *"Nothing goes out without my approval."* — approval exists as an API primitive, but the *operation* around it — who approves, via what channel, within what SLA, escalating to whom — is missing.
- *"Is it getting things right this month?"* — evals are a dev-time notebook, not an operational property you can watch.
- *"What did it cost in October?"* — cost is a log line, not a control.

So every builder — agency, consultant, in-house team — rewrites this 80%
badly on every project. It's undifferentiated, unglamorous work, and it's
exactly where production failures happen.

## The platform

**Speed AI is that 80%, written once:** a TypeScript SDK (durable runs on DBOS
Transact, an append-only Postgres audit spine, an approval gateway with SLAs
and escalation chains, quality monitoring with live sampling and drift alerts,
model routing with per-workspace budgets), plus a reference application — an
inbox manager built entirely on the SDK that is simultaneously the proof, the
demo, and the template your next client project starts from.

Two design decisions carry most of the weight:

1. **One audit log, everything downstream is a projection.** Every input,
   decision, checkpoint, tool call, approval, and eval verdict is an event in
   an append-only log. The console — both the owner's simple mode and the
   builder's power mode — projects that log; the replay player re-executes a
   historical run from the log alone. There is no second state to drift.
2. **Humans approve as an operation, not an API call.** A pending approval is
   a durable, restart-safe record with an SLA, an escalation chain, and an
   audited decision. The owner approves by replying to an email — no login —
   and the decision lands with attribution.

And because untested claims are vaporware, every workflow ships with its own
quality harness: seeded, deterministic synthetic scenarios, graders, cost
capture — run in CI on a mock model, so continuous testing costs nothing.

## The evidence

We don't ask you to believe the architecture. We ask you to run the tests.

**The kill test.** SIGKILL the worker mid-run — mid-approval, even — and
restart it in a fresh process. The run resumes from its last checkpoint, the
owner's email approval still lands and completes the run, and the audit log
alone reconstructs everything that happened. The runtime gate has passed
5 consecutive runs with zero flakes; the approval restart-resume gate the
same way.

**The harness numbers** (from the pinned commit; run them yourself):

```
$ pnpm harness:dealflow
harness: dealflow-triage — 80 scenarios
  accuracy:            100.0%
  cost per scenario:   $0.000020
  gate PASSED
```

The deal-flow pack plants traps for naive agents — near-miss decks, missing
data the agent must *ask* about rather than invent, deck-vs-email
inconsistencies — and a baseline run proves the traps trap. The contracts pack
runs 60 seeded contracts across three severity tiers with per-tier
precision/recall graders and protection graders that fail any agent that
routes around the approval gate.

Model prices, thresholds, budgets, and SLAs are not hardcoded anywhere — they
live in typed config, so the pricing behind every cost number above is
inspectable in the repo.

## Honest limitations

- **The scenarios are synthetic.** Seeded, deterministic, disclosed — not live
  client traffic. They prove the machinery; production accuracy is yours to
  measure with the same harness against your own cases.
- **Self-host scope.** One deployment, many isolated workspaces — the demo
  stack runs entirely on your machine (embedded Postgres), and production deploys
  as containers. There is no hosted SaaS — you own the keys, which is the point.
- **CI runs the mock model.** The real-model path is exercised in dev, not in CI.

## Quickstart

No Docker needed for the demo:

```sh
git clone https://github.com/ethanhanguyen/speedai.git && cd speedai
pnpm install
pnpm dev:console   # embedded Postgres + inbox reference app + owner console
```

The embedded stack — inbox worker, durable runtime, owner console — comes up
running the seeded inbox, approvals included, at zero API cost. The quickstart
was executed on a clean clone for this launch; the timed run is in the repo's
task report.

For a production-shaped deployment, `docker compose up` brings up the same
stack as containers (console, worker, Postgres, S3-compatible artifact
storage). Then make it yours: `pnpm create speedai` scaffolds a customized
workflow pack from a template — the recorded clean-environment run ships a
customized pack with a green harness in about six minutes.

Repo: https://github.com/ethanhanguyen/speedai (MIT)
Docs: https://speedaitech.com/docs · Claims and receipts: `docs/launch/claims.md`
