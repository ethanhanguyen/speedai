# Modules — the SDK

*Speed AI · design doc 3/5*

Eight packages. Each exists because a production failure mode demands it. Each ships with a demo
hook visible in the console, not just in docs.

## runtime

Durable runs. The package that makes an agent a *system*.

- **Intake** — normalized task creation from triggers: email inbound, webhook, schedule, manual
- **Queue** — DB-backed, prioritized, per-workspace concurrency limits
- **Checkpointed execution** — task state persisted at each step; crash resumes, never restarts
- **Retry & escalation** — configurable retry policy; escalation task + owner notification on exhaustion
- Facade over Vercel AI SDK's `ToolLoopAgent`; workflow steps are typed and checkpointed
- **Graph steps (M3.5)** — `defineWorkflow` accepts a step graph: route steps
  (conditions), fan-out over collections (parallel checkpointed steps,
  instance-qualified names), named sub-sequences. Branch decisions live inside
  checkpointed route steps and their results, so replay reconstructs the taken branch;
  definition-time validation fails loudly on unknown branch targets, unreachable
  steps, duplicate names, and fan-out steps writing overlapping state keys
- **`ctx.ask` (M3.5)** — a step can park the run for a typed human answer through the
  approval gateway; the answer is audited with full attribution

**Failure mode it kills:** "the server restarted mid-batch and we lost the run / double-sent emails."

## audit

The append-only spine everything else writes to.

- Event schema: intake, model call, tool call, approval request/decision, eval verdict, config change, escalation
- **Replay:** re-execute any run step-by-step from its log
- **Export:** per-workspace, per-time-range — the compliance-conversation artifact
- **Projections:** console views, quality scoring, and cost rollups all read from here

**Failure mode it kills:** "why did it do that?" asked with nothing to show.

## approval

The human gateway, modeled as an operation rather than a flag.

- Tools declare `requireApproval` with risk level and policy; suspended steps park in a
  **persistent queue**, not memory
- **Delivery:** console approval inbox + email/Slack deep links — owners approve where they live
- **SLAs & escalation:** unanswered requests age out up an escalation chain
- **Roles:** per-workspace approver roles; decisions carry actor, timestamp, and any edits
- **Request kinds (M3.5):** a request carries `kind` (`"action" | "info"`) — an info
  request collects a **typed answer** instead of an approve/reject, through the same
  queue, SLA chain, delivery channels, and decision audit. One queue, one delivery path.
- **Restart-safe resume** — tested on every release; this exact failure mode is documented in
  every incumbent framework and is a stated design constraint here

**Failure mode it kills:** "the agent emailed the client / moved the money / filed the clause flag and nobody approved it."

## quality

Evals as an operational property, not a dev-time ritual.

- **Scenario harness:** seeded synthetic cases per workflow (dev + CI)
- **Live sampling:** score a configurable sample of production runs against the same graders
- **Drift alerts:** accuracy and cost trendlines per workflow; alert builder + owner on movement
- **G/P/P grading:** Goal (output vs ground truth), Process (trajectory), Protection (side effects + approvals obtained)
- LLM-as-judge only in rubric tiers, pinned and disclosed; deterministic checks everywhere else

**Failure mode it kills:** "it worked at launch and quietly got worse when the model updated."

## routing

Cost as a control, not a log line.

- Policy-based model selection: task stage/complexity → cheap or strong model
- Declarative policies: `default`, `cost-capped`, `quality-max`, `cascade` (cheap first, escalate on low confidence)
- Per-workspace budgets; hard caps stop runs, soft caps alert
- Versioned price tables so historical cost reports stay truthful

**Failure mode it kills:** "the invoice tripled and nobody noticed until accounting did."

## memory

Engagement-scoped state across sessions.

- Scope: per-engagement (a deal, a matter, a client thread) — not per-chat
- **Case entity (M4):** the engagement container is first-class — a long-lived case
  that runs attach to (`task.intake` carries an optional `caseId`); scheduled
  follow-up triggers act as the case's heartbeat, which is what makes weeks-long
  processes (negotiations, underwriting, episodes) expressible without hacks
- Typed records (summaries, prior decisions, flags) so the quality engine can inspect what the agent remembered
- Workspace-isolated by the tenancy rule

**Failure mode it kills:** "it re-asked the client for information it already had, twice."

## connect

Integration adapters behind interfaces.

- v1 adapters: **email (IMAP/Graph)**, **calendar**, **document store**, **webhook**
- Each adapter declares capabilities and auth shape; deployments enable what they configure
- Adapters are mockable — which is what makes the quality harness's synthetic scenarios possible

**Failure mode it kills:** integration code tangled into workflow logic, untestable and unswappable.

## console-kit

The console as components, not a monolith.

- **Simple mode components:** queue card, approvals card, quality card ("97% handled correctly"), spend card — business language only
- **Power mode components:** trace viewer, replay player, eval explorer, routing editor, audit explorer
- Embeddable: agencies compose client deliverables from these; white-label by default
- Both modes are projections of the same event log — no parallel state

**Failure mode it kills:** every builder hand-rolling a worse dashboard per client, forever.

## What we deliberately don't build

- **The agent loop** — AI SDK owns it; we facade it
- **Temporal-grade orchestration** — DB-backed queue first; executor interface stays swappable
- **Browser/GUI automation** — not the bottleneck in document-driven workflows
- **Chat surfaces** — runs, queues, scores, approvals; not conversations
- **Vertical logic in the SDK** — all verticality lives in workflow packs and the reference app
