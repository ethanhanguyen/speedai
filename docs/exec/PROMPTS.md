# Speed AI — Execution Prompts (M0–M7)

Each prompt = one fresh agent session. Paste the **Shared Preamble** + the milestone block.
Execution order is sequential unless marked parallelizable. Never start a milestone whose
dependencies are not verified.

| Order | Prompt | Depends on |
|---|---|---|
| 1 | M0 — Scaffold & tooling | — |
| 2 | M1a — Config system + audit spine | M0 |
| 3 | M1b — Runtime (durable execution) | M1a |
| 4 | M1c — Inbox reference app v0 | M1b |
| 5 | M2a — Approval gateway | M1c |
| 6 | M2b — Console v1 (both modes) | M2a |
| 7 | M3 — Quality + routing | M2b |
| 8 | M3.5 — Process expressiveness (defineWorkflow v2 + askHuman) | M3 |
| 9 | M4 — Artifacts + production connect + memory + case + deploy | M3.5 |
| 10 | M5a / M5b — Workflow packs (parallelizable) | M4 + M3.5 |
| 11 | M5c — Pack scaffolding CLI | M5a or M5b |
| 12 | M6 — Launch assets | M5 |
| 13 | M7 — Funnel layer | M6 |

---

## SHARED PREAMBLE (prefix every prompt)

```
You are executing one milestone of the Speed AI project. Work inside the existing repo.

CONTEXT — read before writing any code:
- README.md                          product definition
- docs/architecture.md               system shape, canonical data flow, key decisions
- docs/modules.md                    package specs
- docs/workflows.md                  packs and quality harnesses
- docs/roadmap.md                    milestones and verify gates
- docs/plans/final-plan.md           evidence base, invariants, event registry

STACK (do not introduce alternatives without stating why in the task report):
TypeScript strict · pnpm workspaces · Node 22 · zod · pino · vitest ·
Postgres/LibSQL · DBOS Transact · Vercel AI SDK · Next.js (apps only)

HARD INVARIANTS — violating any one means the task FAILED regardless of tests passing:
1. WIRED DATA FLOW: every audit event type is declared in the registry with its producer(s)
   and consumer(s). `pnpm check:wiring` must pass. No event without a consumer, no consumer
   without a producer, no table column that is never read or written.
2. NO DEAD / UNWIRED / DUPLICATED CODE: zero unused exports (knip). Console projections read
   the audit log — they never re-derive state. One implementation per concern.
3. NO MAGIC NUMBERS / HARDCODED VALUES: SLAs, retry counts, sampling rates, budgets, prices,
   model IDs, cron expressions, thresholds — ALL live in typed zod config with explicit
   precedence: package defaults → deployment env (secrets/DSNs only) → workspace override →
   workflow override. eslint no-magic-numbers is enforced in domain directories.
4. FRONTEND EXPRESSES BACKEND: every audit event type must surface in at least one console
   projection, or be whitelisted as internal-only in the registry. `pnpm check:surface` must pass.
5. NO SILENCE: pino structured logs with workspaceId/taskId/runId on every line. Empty catch
   blocks are forbidden. Every retry, escalation, failure, and SLA breach emits an audit event.
   Progress is observable at every stage.
6. SURGICAL CHANGES: touch only what this task lists. Match existing style. No speculative
   abstractions, no unrequested features, no refactors beyond the task boundary.

WORKING RULES:
- Write the verification test first where practical (the verify gate defines done).
- Run every verification command. Show the output. Never claim done without evidence.
- If a required decision is missing or ambiguous, STOP and report the options — do not
  improvise silently.
- Conventional commits, one logical change per commit.
- Finish your report with: what was built, what was verified (with command output), what was
  deliberately left out, any deviations from this prompt and why.
```

---

## M0 — Scaffold & tooling

```
OBJECTIVE
Repo scaffold and quality tooling. No product code.

DELIVERABLES
1. git init (repo is not yet a git repo). Conventional-commit history from commit #1.
2. pnpm workspace root: package.json, pnpm-workspace.yaml, Node 22 pin (.nvmrc / engines).
3. Base tsconfig: strict, noUncheckedIndexedAccess, exactOptionalPropertyTypes; per-package
   extends only.
4. eslint flat config implementing the invariant rules NOW (even before code exists):
   no-empty catch ban, no-magic-numbers scoped to future domain dirs, import boundaries
   (SDK packages must never import apps/workflows — enforce with eslint-plugin-import or
   dependency-cruiser so the dependency rule is mechanical, not aspirational).
5. knip + ts-prune configured; vitest workspace; changesets; MIT LICENSE; .gitignore;
   .editorconfig.
6. Directory skeleton matching docs/architecture.md EXACTLY (packages: runtime, audit,
   approval, quality, routing, memory, connect, artifacts, console-kit; apps: console, inbox,
   site; workflows: dealflow, contracts) — each with a one-line README placeholder.
7. `check:wiring`, `check:dead`, `check:surface`, `check:config`, `check:silence` as pnpm
   scripts — stubs that pass now, replaced by real implementations in later milestones.
8. Copy docs/plans/final-plan.md into the repo.
9. .github/workflows/ci.yml: lint, typecheck, test, knip, wiring check on every PR.

ACCEPTANCE (run and show output)
- pnpm lint && pnpm typecheck && pnpm test → green on empty packages
- pnpm check:dead && pnpm check:wiring → green
- Directory tree matches docs/architecture.md line for line
- CI workflow validates (actionlint or dry-run)

OUT OF SCOPE: any runtime code, DB schema, UI, Docker files.
```

---

## M1a — Config system + audit spine

```
OBJECTIVE
The two things everything else hangs off: typed config precedence and the append-only
audit event log.

DELIVERABLES
1. packages/config — zod-based settings loader with the documented precedence chain
   (package defaults → env for secrets/DSNs only → workspace override → workflow override).
   Validation at load with actionable errors. Export a typed `loadSettings(scope)` API.
   Every later package consumes this — no package reads process.env directly.
2. packages/audit — the spine:
   a. Event registry: zod schemas for the canonical event types — task.intake, task.state,
      step.checkpoint, model.call, tool.call, artifact.stored, artifact.extracted,
      approval.request, approval.decision, action.executed, eval.verdict, alert.raised,
      escalation.raised, config.changed — each with declared producer(s) and consumer(s)
      and a public/internal flag (drives check:surface in M2b).
   b. Append-only Postgres writer (no update/delete paths exist in code, enforced by
      permissions in migration).
   c. Reader + replay iterator (ordered, filterable by workspace/run).
   d. Export: workspace + time-range → JSONL.
   e. Migrations. workspace_id on every table from day one.
3. check:wiring — real implementation: parse the registry, fail on orphan events,
   dangling consumers, or never-read columns (via schema introspection).
4. Structured logging helper (pino) that injects workspaceId/taskId/runId — the only
   sanctioned way to get a logger.

ACCEPTANCE (tests written first)
- Roundtrip: write events → read → replay a run end-to-end from the log.
- Export produces valid JSONL scoped to workspace + range.
- check:wiring fails a deliberately-orphaned test event and passes the real registry.
- Precedence test: workflow override beats workspace beats package default; secret comes
  only from env.
- Zero direct process.env reads outside packages/config (lint-enforced).

OUT OF SCOPE: runtime execution, model calls, console, approval logic.
```

---

## M1b — Runtime (durable execution)

```
OBJECTIVE
Durable, checkpointed agent runs on DBOS Transact, fully audit-wired.

DELIVERABLES
1. packages/runtime — DBOS-backed executor:
   - Intake: normalized task creation from triggers (interface + mock trigger for now).
   - Queue: priority, per-workspace concurrency limits (values from config).
   - Checkpointed steps: every step boundary persists state AND emits step.checkpoint
     to the audit log. Crash = resume, never restart.
   - Retry & escalation: config-driven policy; exhaustion → escalation.raised event +
     owner notification hook (interface only; delivery lands in M2a).
   - At-least-once semantics with idempotency keys on consequential tool calls.
2. Agent facade over Vercel AI SDK ToolLoopAgent: model calls emit model.call events
   (tokens, USD via a versioned price table from config, routing policy placeholder).
   Tool calls emit tool.call events. Approval-gating hook point stubbed (M2a fills it).
3. Kill-the-worker integration test: start a run, SIGKILL the worker mid-step,
   restart, assert resume from last checkpoint and complete audit reconstruction.

ACCEPTANCE
- Kill/resume test passes repeatedly (run 5×, zero flakes).
- Audit log alone reconstructs the full run (replay equals observed execution).
- Idempotency test: forced double-delivery of a consequential tool call executes once.
- No magic numbers: all retry counts, concurrency limits, prices in config.
- check:wiring green with the new event producers/consumers registered.

DEPENDS ON: M1a. OUT OF SCOPE: approval decisions, console, quality, real email.
```

---

## M1c — Inbox reference app v0

```
OBJECTIVE
Vertical slice of the reference app proving the spine end-to-end — with zero API cost
(mock model) so CI runs free.

DELIVERABLES
1. apps/inbox v0:
   - Mock email adapter (seeded inbox fixtures — this is also the future harness seed).
   - Triage workflow via defineWorkflow: classify each email
     (action-needed / FYI / noise / urgent) with deterministic rules first; LLM
     classification behind a config flag (mock model in CI, real model in dev).
   - Run history JSON output per run.
   - Daily digest stub (emits the event; delivery lands in M2a).
2. defineWorkflow API finalized in packages/runtime: typed steps, triggers
   (emailInbound, manual), tools with risk levels + approval policy field,
   outputs schema, quality config block (graders/sampling/scenarios — accepted and
   stored now, consumed in M3).
3. docs: "authoring a workflow" page started from this real example.

ACCEPTANCE
- pnpm dev:inbox processes the seeded inbox end-to-end; run history JSON valid;
  audit log reconstructs everything.
- CI completes with zero external API calls (mock model via config).
- check:wiring and check:dead green; invariants lint clean.

DEPENDS ON: M1b. OUT OF SCOPE: approval decisions, console, live sampling.
```

---

## M2a — Approval gateway

```
OBJECTIVE
Human approval as an operation: SLA, roles, escalation, attribution, restart-safe resume.

DELIVERABLES
1. packages/approval:
   - Persistent approval queue (DB, not memory) with SLA timers from config.
   - Escalation chains per workspace role; SLA breach → escalation.raised + notification hook.
   - Decision records: approve/reject/modify with actor, timestamp, edits — fully audited.
   - Delivery channel abstraction: console inbox + HumanLayer adapter (email/Slack)
     behind the interface; channels enabled per workspace via config.
2. Wire into runtime: requireApproval tools suspend the run (checkpoint), resume on
   decision with full attribution.
3. Inbox app: the send-reply tool becomes approval-gated; internal categorization stays
   autonomous.
4. Integration test: request approval → SIGKILL worker → restart in a fresh process →
   approve via the email channel → run resumes and completes; decision audited.

ACCEPTANCE
- Restart-resume test passes 5×, zero flakes.
- The zero-context owner test: a person with no project knowledge completes an email
  approval unaided (manual test, record it in the task report).
- Every SLA threshold, escalation chain, and channel flag lives in config.
- Protection grading hook exposed for quality (M3 consumes: approval obtained = check).

DEPENDS ON: M1c. OUT OF SCOPE: console UI, quality scoring, drift alerts.
```

---

## M2b — Console v1 (both modes)

```
OBJECTIVE
The owner console as projections of the audit log — simple mode and power mode, same
data layer, zero parallel state.

DELIVERABLES
1. apps/console (Next.js) on shadcn/ui + TanStack:
   - Simple mode: queue card, approvals card (with inline approve/reject), quality
     placeholder, digest view — business language only, zero jargon.
   - Power mode: run list, trace viewer (rendered from audit events), replay player
     (step-through from the log), audit explorer with export.
2. Typed RPC layer generated from the event schema + audit reader API — no hand-written
   API types.
3. check:surface — real implementation: every public audit event type must appear in ≥1
   console projection; report whitelisted internal events explicitly.
4. White-label: no Speed AI branding in the console; workspace-level theming config.

ACCEPTANCE
- All simple-mode cards render from live projections of a running inbox instance.
- Replay player re-executes a historical run step-by-step from the log.
- check:surface green; the generated types compile against the real event schemas.
- Simple mode passes a jargon audit: no SDK/engineering terms visible to the owner role.

DEPENDS ON: M2a. OUT OF SCOPE: quality cards with real numbers (M3), artifacts UI (M4).
```

---

## M3 — Quality + routing

```
OBJECTIVE
Evals as operations: scenario harness, live sampling, drift alerts — and cost as control.

DELIVERABLES
1. packages/quality:
   - Scenario harness runner: seeded synthetic cases per workflow (deterministic from
     seed), G/P/P graders (deterministic primary; pinned LLM judge only for rubric tiers,
     judge identity in config and disclosed in output).
   - Live sampling scheduler: config-driven rate/min/window per workflow; scores live
     runs from the audit log → eval.verdict events.
   - Drift monitor: accuracy/cost trendlines → alert.raised on movement (thresholds in
     config), surfaced to builder AND owner.
   - promptfoo evaluated as CI runner behind an adapter interface — adopt or reject with
     a written reason in the task report.
2. packages/routing: policies (default, cost-capped, quality-max, cascade), per-workspace
   budgets (hard cap stops, soft cap alerts — both emit events), versioned price tables.
3. Inbox harness: 20 seeded scenarios with deterministic graders; harness runs in CI.
4. Console: quality card now shows real sampled accuracy; spend card shows real rollups.

ACCEPTANCE
- CI fails on a deliberately injected quality regression AND on a cost-per-scenario
  regression beyond threshold.
- Live sampling produces eval.verdict events consumed by the drift monitor and console
  (check:wiring proves the chain).
- Same harness under 2 routing policies produces a cost/quality comparison in one command.
- All rates, thresholds, budgets, prices in config; check:config green.

DEPENDS ON: M2b. OUT OF SCOPE: artifacts/multimodal, new packs.
```

---

## M3.5 — Process expressiveness (defineWorkflow v2 + askHuman)

```
OBJECTIVE
Real client processes branch, fan out, and wait on people — the flat step list cannot
carry them. Expose the durable machinery M1b already runs (one DBOS workflow per task;
ctx.step → DBOS.runStep) as a step graph. No new engine, no child workflows, no new
audit event types.

DELIVERABLES
1. Mechanism test FIRST (it defines the API shape): parallel DBOS.runStep calls with
   instance-qualified step names (e.g. "analyze[doc3]") survive SIGKILL and resume;
   results stay replay-stable. If DBOS v5 cannot support this, STOP and report — the
   fallback design (sequential route steps) needs a decision, not improvisation.
2. defineWorkflow v2 in packages/runtime:
   - the step list becomes a graph: route steps (conditions), fan-out over
     collections (parallel steps, per-workspace concurrency from config), named
     sub-sequences for reuse;
   - the runner interprets the graph: every executed step still goes through
     ctx.step — step.checkpoint started/completed/failed + results are unchanged;
   - branch decisions are made INSIDE checkpointed route steps and recorded in
     state, so replay reconstructs the taken branch from step.checkpoint results —
     zero new event types (invariant 1);
   - definition-time validation with paths, mirroring the tool-surface enforcement:
     unknown branch targets, unreachable steps, duplicate names, fan-out items
     writing overlapping state keys — all fail at load.
3. askHuman (packages/approval + packages/runtime):
   - approval requests gain kind ("action" | "info"); an info request carries the
     question and a zod answer schema; the decision record carries the typed answer;
   - ctx.ask(question, schema) parks the run in a waiting step — the SAME persistent
     queue, SLA chain, delivery channels, escalation, and decision audit as M2a
     (one queue, one delivery path — no duplicated machinery, invariant 2);
   - registry payload schemas for approval.request/approval.decision updated; every
     new payload field has a declared producer AND consumer (check:wiring).
4. apps/inbox exercises both (the reference app is the contract): one branch (e.g.
   urgent senders skip the draft step) and one ask (missing information → the owner
   answers via email → the run resumes with the answer attributed and audited).
5. Console: the approvals card renders info-requests as questions with an answer
   affordance — simple mode stays jargon-free (M2b's jargon audit applies).
6. docs/authoring-a-workflow.md grows the v2 section FROM the real inbox example
   (this doc's rule: working code, not aspiration).

ACCEPTANCE (tests written first, run and show output)
- Branch-and-kill: SIGKILL mid-branch → fresh process resumes on the taken branch;
  the audit log reconstructs which branch was taken and why (the route result).
- Fan-out idempotency: kill at item k of N → resume completes only unfinished items;
  zero double-execution (idempotency keys compose with instance-qualified names).
- askHuman restart-resume: ask → SIGKILL → answer via email in a fresh process →
  the run resumes with the answer attributed and audited; 5× zero flakes.
- SLA: an unanswered ask walks the escalation chain; exhaustion escalates loudly.
- A branched inbox harness scenario runs in CI at zero API cost (mock model).
- All knobs (fan-out concurrency, answer limits, SLA reuse) in typed config;
  check:config green. check:wiring · check:surface · check:silence · lint ·
  typecheck · tests all green.

DEPENDS ON: M3. OUT OF SCOPE: case entities (M4, with memory), new packs, artifacts.
```

---

## M4 — Artifacts + production connect + memory + case + deploy

```
OBJECTIVE
Multimodal inputs, production email, memory, multi-workspace isolation, one-command deploy.

DELIVERABLES
1. packages/artifacts:
   - Content-addressed binary store with driver interface (local + S3/MinIO drivers).
   - Extraction pipeline: PDF/docx → text+tables (docling as a Python sidecar OR pure-TS
     UnPDF — spike both, decide with a written tradeoff); image → VLM via routing;
     audio → ASR (Deepgram via config, or faster-whisper sidecar).
   - artifact.stored / artifact.extracted audit events with input/output hash references.
2. packages/connect: production email adapter (IMAP and/or Graph via config) replacing
   the mock in inbox; attachment handling routes through artifacts.
3. packages/memory: engagement-scoped typed records, workspace-isolated, consumed by the
   inbox workflow (e.g., prior decisions on the same thread) — including the CASE
   ENTITY: a long-lived engagement that runs attach to (task.intake payload gains an
   optional caseId — a schema field, not a new event type), so weeks-long processes
   are first-class. The console's case view is a projection of the same log.
4. Multi-workspace isolation: schema-level enforcement + adversarial test suite
   (cross-workspace reads must fail).
5. Docker compose full stack: console + worker + Postgres (+ sidecars) with `docker
   compose up`; deployment config documented; default admin/workspace bootstrap flow.

ACCEPTANCE
- Receipt-image task end-to-end: image in → extraction (graded) → decision → audit trail
  references artifact hashes.
- Two workspaces, one deployment, zero cross-leakage (adversarial tests pass); case
  isolation covered by the same suite; a case view lists the runs attached to it,
  projected from the log (check:surface).
- Fresh deploy on a clean machine < 15 minutes (timed, recorded).
- All provider choices (VLM, ASR, PDF path) in config; no provider names hardcoded.

DEPENDS ON: M3.5. OUT OF SCOPE: new workflow packs, voice.
```

---

## M5a — Pack: dealflow (parallelizable with M5b)

```
OBJECTIVE
workflows/dealflow — VC deal-flow triage pack on the SDK, with its quality harness.

DELIVERABLES
1. Workflow: inbound decks/emails/intros → thesis-fit classification → scoring →
   triage decision (pass / learn-more / partner-review) → partner one-pager draft.
   Outbound contact approval-gated.
2. Scenario generator: deterministic from seed — synthetic decks (PDF via artifacts
   pipeline), email threads, fund thesis configs; planted traps: near-miss decks,
   missing data (agent must ask, not invent), email-vs-deck inconsistencies.
3. Harness: 80 scenarios, graders for decision/memo/score, cost capture.
4. Pack README: what it does, how to customize (thesis = config), harness usage.

ACCEPTANCE
- Full harness green; cost per scenario within config threshold; traps actually trap
  (a naive rules agent fails planted-trap scenarios — prove with a baseline run);
  the missing-data trap passes only when the agent uses askHuman (an inventing agent
  fails it).
- Pack builds without any SDK modification — proves the seam.

DEPENDS ON: M4 and M3.5 (branching, fan-out, askHuman).
```

## M5b — Pack: contracts (parallelizable with M5a)

```
OBJECTIVE
workflows/contracts — legal first-pass review pack; the approval gate as the feature.

DELIVERABLES
1. Workflow: NDA/MSA intake → clause flags → markup suggestions → approval-gated
   routing; nothing leaves draft state without sign-off.
2. Scenario generator: clause-library contracts with planted issues at three severity
   tiers (fatal / material / minor).
3. Harness: 60 contracts × 3 tiers; flag precision/recall by tier; Protection checks
   verify every consequential action has a completed approval record.
4. Pack README as in M5a.

ACCEPTANCE
- Harness green including Protection checks (skip-the-gate agents fail — prove with a
  baseline run).
- Restart-safe approval behavior holds under pack-level load (re-run M2a test through
  this pack).

DEPENDS ON: M4 and M3.5 (branching, fan-out, askHuman).
```

## M5c — Pack scaffolding CLI

```
OBJECTIVE
pnpm create speedai — agencies spin up customized packs from templates.

DELIVERABLES
1. create-speedai CLI: choose a base pack → name/branding → config scaffold → git init
   → first harness run instructions.
2. Pack-author tutorial: "ship a customized pack in under a day" — written FROM the real
   CLI output, not aspirational docs.

ACCEPTANCE
- In a clean environment, a developer who has never seen the repo follows only the
  tutorial and ships a customized pack with a green harness run. Time it; record it.
```

---

## M6 — Launch assets

```
OBJECTIVE
Everything the launch needs — evidence-backed content, no vaporware claims.

DELIVERABLES
1. Launch post: "The 80% of every agent project nobody writes twice" — structured as:
   the 80/20 problem → the platform → evidence (reference app, audit/replay demo,
   harness numbers with config-disclosed pricing) → honest limitations (synthetic
   scenarios, self-host scope) → quickstart.
2. Demo video (60–90s) script + shot list: owner approving via email → power-mode
   replay of the same action → quality card with real numbers.
3. Site (apps/site): landing (both skins: dev quickstart above the fold, buyer
   evidence below), docs mirror, changelog.
4. README polish pass informed by M0's 3-reader test findings.
5. Distribution kit: HN post, r/LangChain post, X thread, agency-community posts —
   each tailored, not copy-paste.

ACCEPTANCE
- Every claim in the launch post traces to a demonstrated feature or a reproducible
  number; verify claim-by-claim with a linked command or recording.
- All links, quickstart steps, and video shots tested on a clean machine.
```

---

## M7 — Funnel layer (ongoing)

```
OBJECTIVE
Convert attention into agency relationships and qualified inbound.

DELIVERABLES
1. Project-template gallery (packs as starting points, license-clean).
2. Client-proposal one-pager template for agencies ("what you get, what it costs to
   build without Speed AI").
3. ROI framing page: the analyst-hour math, cost-per-task from real harness numbers.
4. Pilot-intake path (form → workspace provisioning guide for the agency).
5. Attribution: how inbound is tracked and counted against the M7 verify gate.

ACCEPTANCE
- Attribution mechanism works end-to-end (test submission → counted).
- All funnel artifacts consistent with launch-post claims (evidence-first review).
```

---

## Standing rules for every session

- One milestone per session. If it finishes early, stop and report — do not pull the next
  milestone in uninvited.
- Update docs/roadmap.md status markers at milestone completion.
- Any invariant conflict discovered mid-task: stop, report the conflict and options.
  Invariants win over deadlines.
```
