# Architecture

*Speed AI · design doc 2/5*

## System shape

```
                    ┌──────────────────────────────────────────────┐
   business inputs  │  WORKER (SDK runtime)                        │
  ─────────────────▶│  intake → queue → agent run (checkpointed)   │
  email, webhook,   │           │                                  │
  schedule, manual  │           ▼                                  │
                    │  audit event log ◀── every package writes    │
                    │           │                                  │
                    │  approval gateway ──▶ email / Slack / inbox  │
                    │           │                                  │
                    │  quality engine ──▶ sampled scoring, alerts  │
                    └──────────────────────────────────────────────┘
                                     │  Postgres/LibSQL (single durable store)
                                     ▼
                    ┌──────────────────────────────────────────────┐
                    │  CONSOLE (Next.js)                           │
                    │  simple mode ◀──▶ power mode                 │
                    └──────────────────────────────────────────────┘
```

One deployment, one database, N workspaces. The worker executes workflow tasks; the console reads
the same event log the worker writes. There is no second source of truth.

## The monorepo

```
packages/                SDK — the control plane
  runtime/               Durable runs: intake, queue, checkpoints, retry, escalation
  audit/                 Append-only event log; replay; export
  approval/              Gateway + delivery channels; roles; SLAs
  quality/               Eval engine; sampling; drift alerts
  routing/               Model routing; budgets
  memory/                Engagement-scoped persistent state
  connect/               Integration adapters (email, calendar, CRM, docs)
  artifacts/             Content-addressed artifact store; extraction pipeline
  console-kit/           Console primitives: simple + power components

apps/
  console/               Owner console (Next.js) — simple + power modes
  inbox/                 Reference app: complete deployable inbox manager
  site/                  speedaitech.com

workflows/               Workflow packs (vertical logic + quality harness)
  dealflow/              VC deal-flow triage
  contracts/             Legal contract first-pass review
```

Dependency rule: workflow packs and the reference app depend on SDK packages; SDK packages never
depend on workflows. `connect/` adapters are behind interfaces so a deployment enables only what
it configures.

## Key decisions

### 1. Agent loop: build on Vercel AI SDK, don't own it

The loop is solved (AI SDK 19.8M weekly downloads; Mastra; LangGraph.js). `runtime/` wraps
`ToolLoopAgent` behind a facade and adds what none of them ship: checkpointed task state, queue
integration, escalation paths, and audit wiring. **Escape hatch:** the facade is one interface;
if durable-execution needs outgrow it, the loop implementation is swappable without touching
workflows.

### 2. Durable execution: DB-backed, not Temporal

Agencies deploy for 10-person businesses; nobody runs Temporal for that. `runtime/` implements a
Postgres/LibSQL-backed queue with:

- **Checkpointed runs** — task state persisted at each step; crash = resume, not restart
- **At-least-once semantics with idempotency keys** on consequential tool calls
- **Retry with escalation** — N failures → escalation task + owner notification
- **Swappable executor interface** — Temporal/Inngest adapters possible later without API change

### 3. The audit log is the spine

`audit/` is an append-only event log that every other package writes to and nothing edits:
intake events, model calls, tool calls, approval requests and decisions, eval verdicts, config
changes, escalation events. Consequences:

- **Replay** — any run re-executes step-by-step from its log
- **Trace viewer** — power mode renders the log; simple mode renders summaries of it
- **Export** — per-workspace export for compliance conversations
- **Grading input** — the quality engine scores runs *from the log*, never from agent self-reports

### 4. Multi-tenancy from day one

Every table carries `workspace_id`. Workspaces isolate: audit trails, approval roles, budgets,
memories, integrations, and console access. Agencies run one deployment for many clients; nothing
crosses a workspace boundary. This is a schema-level decision, not a feature flag — retrofitting
tenancy is the classic platform death march.

### 5. Approval is a workflow, not an API flag

`approval/` models the *operation*: a request has an SLA, an escalation chain, a delivery channel
(console inbox, email, Slack), a decision record, and an audit entry. Non-technical owners approve
where they already live; every decision lands back in the run with full attribution.

## The workflow seam

Workflows declare logic; the platform provides everything else:

```ts
defineWorkflow({
  name: "inbox-triage",
  triggers: [emailInbound({ folder: "INBOX" }), manual()],
  steps: [...],                    // typed, checkpointed steps
  tools: [draftReply, updateCrm],  // each declares risk level + approval policy
  outputs: { triage: TriageSchema, memo: MemoSchema },
  quality: {                       // the workflow's quality harness
    graders: [triageAccuracy, memoRubric],
    sampling: { rate: 0.1, min: 20, window: "24h" },
    scenarios: "./scenarios",      // seeded synthetic cases for CI + dev
  },
});
```

The platform handles: queueing, checkpointing, audit, approval routing, cost accounting,
sampling, and console rendering. The workflow author writes only the middle.

### Process complexity lives in the graph, not the prompt

Real client processes branch, fan out, wait on people, and span weeks. The prompt per
step stays narrow — deliberately: narrow prompts are what the quality engine can grade.
Complexity is carried by the *structure* (M3.5):

```ts
steps: [
  { name: "extract-clauses", run: ... },
  fanOut({ name: "analyze-clause", over: "clauses", into: "clauseAnalyses", item: ... }), // parallel checkpointed steps, "analyze-clause[i]" names
  route({                                                  // branch decision, checkpointed;
    name: "decide-path",
    targets: { escalate: "escalate-draft", normal: "draft-markup" },
    decide: ({ state }) => Promise.resolve(state.severity === "fatal" ? "escalate" : "normal"),
  }),
  ask({ name: "missing-schedules", into: "schedules", question: ..., schema: ScheduleListSchema }), // parks the run for a typed answer
  { name: "draft-markup", run: ... },
]
```

Three structural primitives, no new engine. The graph compiles onto the same
checkpointed `DBOS.runStep` machinery the runtime already executes: branch decisions are
made inside checkpointed route steps and their recorded results (`{ branch, target }`)
reconstruct every branch taken from `step.checkpoint` events — zero new event types.
Fall-through is the rule (mutually exclusive branches exit with terminator routes);
graphs are forward-only. `ask` generalizes the
approval gateway: a request gains a kind (`"action" | "info"`); an info request parks the
run for a typed answer through the same queue, SLA chain, and delivery channels. And
weeks-long processes get a first-class **case entity** (M4, with `memory`): a long-lived
engagement that runs attach to (`task.intake` carries an optional `caseId`), with
scheduled follow-up triggers as its heartbeat. The prompt stays naive; the process
carries the complexity — which is exactly what makes every judgment slot gradeable.

## Quality model

Borrowed from the G/P/P shape, applied as *operations* rather than a leaderboard:

- **Goal** — did the final output match ground truth (deterministic checks primary)
- **Process** — was the trajectory sane (step presence, order, forbidden calls)
- **Protection** — no forbidden side effects; required approvals actually obtained

Applied three ways by `quality/`:

1. **Dev/CI:** full harness run against seeded scenarios — every PR, every deploy
2. **Live sampling:** score a sample of production runs (rate configurable per workflow)
3. **Drift alerts:** accuracy/cost trendlines; alert the builder and the owner when they move

## Design principles

1. **The log is the truth.** UI, grades, and exports are projections of one event log.
2. **Non-technical owners are a design constraint,** not a nice-to-have. Simple mode is first-class.
3. **Every SDK package must justify itself against a real failure mode,** not against a competitor feature matrix.
4. **Boring infrastructure.** Postgres, JSONL, HTTP. No exotic dependencies an agency can't operate.
5. **The reference app is a contract.** Anything the SDK can't express as the inbox app breaks the promise; fix the SDK.
