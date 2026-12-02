# Vision & Positioning

*Speed AI · design doc 1/5*

## The problem: frameworks stop at the wrong finish line

The 2026 agent ecosystem has solved the loop. LangGraph, Mastra, Vercel AI SDK — pick one and
you have a working agent in an afternoon. Then a real business asks real questions and the
framework goes silent:

- *"Is it actually running right now? What did it do today?"* — frameworks have no run history,
  no queue, no progress surface.
- *"Is it getting things right?"* — frameworks treat evals as a dev-time afterthought, not an
  operational property you can watch over time.
- *"Why did it send that email?"* — no audit trail a non-engineer can read or an auditor can export.
- *"Nothing goes out without my approval."* — approval exists as an API primitive; the *operation*
  around it (who approves, via what channel, within what SLA, with what escalation) is missing.
- *"What did it cost this month?"* — cost is a log line, not a control.

Every builder — agency, consultant, in-house team — rewrites this 80% badly on every project.
It is undifferentiated, unglamorous, and exactly where production failures happen.

**Speed AI is that 80%, built once, built properly, shipped as an SDK plus a reference
application.**

## What Speed AI is

An **agent operations platform**: the control plane between "an agent" and "a production system
a business owner trusts."

- **An SDK** — TypeScript packages covering durable runs, audit, approval, quality monitoring,
  cost control, memory, and integrations.
- **A reference app** — a complete, deployable inbox manager built entirely on the SDK. It is
  simultaneously the proof, the demo, and the template every client project starts from.
- **Workflow packs** — productized vertical workflows (deal-flow triage, contract review), each
  shipping with its own quality harness, ready for an agency to customize and resell.

## Who builds on it

**Agencies, consultants, and freelance engineers** building agent applications *for* business
clients. Their economics define the product:

| Their reality | What Speed AI must do |
|---|---|
| Margin = delivery speed | The 80% must exist on day one of the project |
| Non-technical client owners | Console speaks business outcomes; approvals arrive via email/Slack |
| Many clients, one team | Multi-tenant workspaces with isolated audit trails |
| Ongoing retainers, not one-offs | Quality monitoring + drift alerts give them a reason (and a duty) to keep watching |
| They must own the client relationship | White-label-able console; no Speed AI branding in client deliverables |

Secondary audiences (in-house eng teams, SaaS founders) are served by the same SDK but are not
who the docs and defaults are tuned for.

## The owner console: both modes

The business owner and the building engineer share one data layer and get two renderings:

- **Simple mode** — queue depth, approvals waiting, "97% handled correctly this month," spend
  this month. Zero jargon. This is what the owner sees.
- **Power mode** — trajectory replay, eval runs and deltas, routing configs, audit explorer.
  This is what the builder sees when the owner calls at 9pm.

Same event log underneath; `console-kit` ships both as embeddable components.

## Evals vs. benchmarks

Public benchmark leaderboards are a 2026-solved game (AutomationBench, Thinkingbox,
CommerceAgentBench) — and they measure agents, not operations. Speed AI's eval machinery serves a
different job: **every workflow pack ships with a quality harness** — seeded synthetic scenarios,
deterministic graders, and cost capture — that runs at dev time, in CI, and continuously against
live runs. Evals are the quality-monitoring subsystem, not the product's headline.

## What success means

| Metric | Target | Why |
|---|---|---|
| GitHub stars | 1,000+ within 6 months of launch | Leading indicator for both real goals |
| Reference-app deploys | 100+ completed quickstarts | Proof the "80% is done" claim holds |
| Agency adoption | 3+ public case studies from agencies running client workloads | The builder persona validated |
| Qualified inbound | 10+ conversations (services, pilot, partnership) attributed to the repo | The funnel |
| External contributors | 3+ by month 3 | The SDK boundary is real, not accidental |

## Non-goals

- **Not another agent framework.** We build on Vercel AI SDK and own the operations layer.
- **Not a hosted SaaS (yet).** Self-hosted, MIT, docker-compose-first. A hosted offering is a
  business decision after adoption, not an architecture assumption.
- **Not autonomous-by-default.** Approval gates and audit trails are structural, not optional.
- **Not a chat product.** Runs, queues, scores, approvals — not conversations.
- **Not workflow-specific.** The SDK has zero knowledge of inboxes or contracts; all verticality
  lives in packs and the reference app.
