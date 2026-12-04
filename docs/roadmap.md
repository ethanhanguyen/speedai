# Roadmap

*Speed AI · design doc 5/5*

Built in public. Milestones are sequenced so the repo is credible at every cut-line: if life
happens after M2, the repo still stands (SDK slice + reference app + console).

## M0 — Repo + positioning · *week 1* · **STATUS: done ✅**

- README (done), design docs (done), MIT license, repo scaffold (TS strict, pnpm, changesets)
- README tested on 3 target readers (1 agency owner, 1 TS dev, 1 business owner): the "80% is
  done" promise understood in 30 seconds
- ✅ Done: README, vision, architecture, modules, workflows, this roadmap
- ✅ Done (M0 exec): git repo, pnpm workspace + Node 22 pin, strict tsconfig base, eslint flat
  config with invariant rules (no-empty, no-magic-numbers, import boundaries, process.env ban),
  knip + ts-prune, vitest, changesets, LICENSE, directory skeleton (incl. `packages/artifacts`),
  check:* script stubs, CI workflow (actionlint-validated)

## M1 — Spine slice · *weeks 2–5* · **STATUS: done ✅**

- `runtime` (DB-backed queue + checkpointed runs + AI SDK agent facade), `audit` (event log +
  replay)
- `apps/inbox` v0: email intake → triage workflow → run history in JSON
- **Verify:** kill the worker mid-run; it resumes from checkpoint; full audit log reconstructs
  the run end-to-end
- ✅ Done (M1a exec): `packages/config` (zod precedence chain: defaults → env secrets/DSNs only
  → workspace → workflow; secret-in-override rejected; actionable load errors), `packages/audit`
  (14-event registry with producers/consumers/surface flags, append-only Postgres writer with
  app-role INSERT/SELECT-only permissions, keyset-paged reader + streaming replay iterator,
  JSONL export, ordered SQL migrations with workspace_id on day one, check:wiring engine:
  orphan/drift/coverage), pino logger helper with workspace/task/run bindings + secret redaction.
  Gates: lint · typecheck · 23 tests · knip · check:wiring all green (embedded-Postgres test
  harness, no Docker required).

- ✅ Done (M1b exec): `packages/runtime` — durable executor on DBOS Transact (`@dbos-inc/dbos-sdk`
  v5): MockTrigger intake → `task.intake`; DB-backed queue with priority, atomic claims and
  config-driven per-workspace concurrency; checkpointed steps emitting `step.checkpoint` from
  inside the checkpoint (replay-safe); config-mapped step retries, exhaustion → `escalation.raised`
  + owner-notification hook (delivery = M2a); deterministic run ids (`run_<task id>`) and
  workflow ids; startup reconciliation for claimed-but-never-started and errored runs; AI SDK
  `ToolLoopAgent` facade emitting `model.call` (tokens + USD from a versioned config price
  table; unpriced models fail loudly) and `tool.call`; consequential tools pass the
  `ApprovalGate` hook point (auto-approve stub until M2a) and run under idempotency keys
  (`runtime.tool_executions`, execute-once under forced double delivery). `config.changed`
  emitted per loaded-settings change. Kill-the-worker gate: SIGKILL mid-step → restart in a
  fresh process → resume from last checkpoint, audit log reconstructs the run, 5×/run zero
  flakes. check:silence is now a real check (no console logging, no empty catches,
  failure-path events declared). Gates: lint · typecheck · 42 tests · knip · check:wiring
  (registry + runtime tables) · check:silence all green.

- ✅ Done (M1c exec): `apps/inbox` v0 — the vertical slice proving the spine end-to-end at
  zero API cost. `defineWorkflow` finalized in `packages/runtime`: typed checkpointed steps
  (state merged inside the checkpoint), trigger declarations (`emailInbound`/`manual`/
  `schedule`), a mechanically enforced tool surface (risk levels + approval policy;
  undeclared tool calls fail the run), validated output schemas recorded in the audit log
  via a reserved `outputs` checkpoint, and the quality block (graders/sampling/scenarios)
  accepted and stored for M3. `packages/config`: per-workflow config slices
  (`settings.workflow["<name>"]`) through the full precedence chain, per-key change
  records. `packages/audit`: `digest.emitted` event registered; completed `step.checkpoint`
  events now carry their result (replay reconstructs outputs, not just order); reader
  gained a `taskId` filter and replay is taskId-based (intake has no runId). `apps/inbox`:
  mock email adapter over seeded fixtures (the future harness seed), triage workflow
  (deterministic rules first; LLM classification behind the config flag — mock model in
  CI, real provider in dev), run-history JSON per run as a pure audit-log projection
  (written as a durable step), daily digest stub emitting `digest.emitted` (delivery M2a).
  Gates: lint · typecheck · tests (runtime workflow suite + app e2e + LLM-path e2e) ·
  knip · check:wiring · check:silence all green; `pnpm dev:inbox` processes the seeded
  inbox end-to-end with zero external calls.

## M2 — Approval + console v1 · *weeks 6–9* · **STATUS: done ✅ (M2a + M2b)**

- `approval`: persistent queue, email/Slack delivery, decision audit
- `console` v1: simple mode (queue, approvals, digest) + power mode (run history, replay)
- Reference app runs end-to-end: real email in → categorized, drafted, approval-gated, sent
- **Verify:** approve from email in a fresh process after worker restart; owner with zero
  context completes an approval unaided
- ✅ Done (M2a exec): `packages/approval` — persistent approval queue (`approval.requests`,
  replay-stable ids derived from run+tool+args so a DBOS step replay re-enters the SAME
  pending approval), append-only decision records (`approval.decisions`, INSERT/SELECT
  permission only) with actor/timestamp/channel/edited-args + the audited `approval.decision`
  event (channel added to the payload), SLA escalation chains walked tier-by-tier inside
  the waiting step (`escalation.raised` per breach; chain exhausted → runtime escalation
  closes the run), delivery layer (console queue + email transport seam + HumanLayer
  HTTP client; channels enabled per workspace via `settings.approval.enabledChannels`),
  actor authorization against configured roles, and the protection hook `readDecision()`
  for M3. `packages/runtime`: the gate seam is live — modify decisions carry schema-validated
  edited args through the tool path; the auto-approve stub is deleted (an unconfigured
  gate fails consequential calls loudly); `defineWorkflow` now mechanically enforces
  consequential ⟺ approvalPolicy "required". `apps/inbox`: send-reply is approval-gated
  (deterministic draft; categorization stays autonomous), digest delivery wired through
  the channels, owner replies processed from the email reply folder on the configured
  poll interval. Gates: lint · typecheck · 56 tests · knip · check:wiring (incl. approval
  tables) · check:silence green. Restart-resume gate: request → SIGKILL mid-approval →
  fresh process → owner approves via email → run resumes and completes with the decision
  audited — 5× zero flakes. Zero-context owner test recorded in the task report.
- ✅ Done (M2b exec): `packages/console-kit` — pure projections of the audit log
  (`buildQueueCard`, `buildApprovalsCard`, `buildQualityCard`, `buildDigestView`,
  `buildRunList`, `buildTrace`, `buildReplay` — all view models built from events,
  no parallel state, no re-derived state) plus the simple/power React primitives and
  the typed projection manifest: the machine-checkable surface contract that maps
  every registry event type to the projections that render it. The console's API
  types are derived (audit `EventPage`/`AuditEventRecord` + approval
  `SubmitDecisionResult` + the projection view models) — zero hand-written API types.
  `apps/console` (Next.js 16, Turbopack, Tailwind 4, TanStack Query): simple mode
  (queue, approvals with inline approve/reject through the approval gateway's
  `submitDecision` on the console channel, quality card with honest empty state
  until M3, digest view), power mode (run list → trace viewer + replay player
  step-through from the log, audit explorer with keyset paging and JSONL export).
  One projection pass feeds all simple cards; route handlers log every request via
  the pino helper. White-label by default: app name/accent come from
  `settings.console.theme` (workspace-layer theming; dev demo renders "Acme
  Operations"), `settings.console` carries every page size, refresh interval, scan
  cap, port, and the audited actor. `check:surface` is real: cross-references the
  registry against the manifest, fails uncovered public events, prints the
  internal-only whitelist. New in config: `console` section (schema + load merge +
  override layers) and the `SPEEDAI_WORKSPACE_OVERRIDES` env pass-through so
  multi-process deployments share the workspace layer. Live acceptance: `pnpm
  dev:console` boots embedded Postgres + the inbox app + the Next dev server;
  cards project the running instance (9 tasks, 2 pending approvals), a console
  decision was submitted live (`applied: true`, audited `approval.decision` with
  channel "console"), trace/replay/explorer/export all read the same log. Gates:
  lint · typecheck · 108 tests · knip · check:wiring · check:surface ·
  check:silence green; `next build` clean (SDK packages externalized for the
  durable-execution SDK's optional telemetry imports).

## M3 — Quality + cost · *weeks 10–13* · **STATUS: done ✅**

- `quality`: scenario harness runner, live sampling, G/P/P graders
- `routing`: policies + per-workspace budgets
- Inbox app ships its first quality harness (20 seeded scenarios, deterministic graders)
- **Verify:** PR fails CI on harness regression; sampled accuracy + spend visible in simple mode
- ✅ Done (M3 exec): `packages/quality` — G/P/P grader framework grading FROM THE AUDIT LOG
  (deterministic primary: field/exact-output, step trajectory, forbidden tools, approval-obtained
  protection; pinned LLM judge only for rubric tiers, judge identity from `settings.quality.judge`
  and disclosed in every verdict), seeded scenario schema + deterministic loader, harness runner
  emitting `eval.verdict` per verdict with cost/latency capture from `model.call`, and the
  config-thresholded CI gate (accuracy floor + cost-per-scenario ceiling; zero scenarios = fail).
  Live sampling scheduler: deterministic FNV-1a rate-based picking with min-per-window top-up,
  workflow attribution via `task.intake.workflow`, process+protection graders per sampled run.
  Drift monitor: per-workflow accuracy/cost trendlines over config windows → scoped
  `alert.raised` (new `scope` payload field) with log-derived cooldown — no parallel alert state.
  promptfoo evaluated behind the `EvalRunner` seam and REJECTED with a written reason (task
  report): duplicate grading concern (invariant 2), untyped YAML config layer (invariant 3),
  requires provider API keys in CI (breaks zero-cost CI). `packages/routing` — policies
  `default`/`cost-capped`/`quality-max`/`cascade` (cascade escalates on a workflow-declared
  confidence signal below the config threshold; no signal = cost-first cheap), per-workspace
  budgets summed from the log via the audit reader: soft cap → `alert.raised` warning, hard cap
  → critical alert + the runtime claim gate holds NEW runs for breached workspaces (running runs
  finish; no new task state invented), `assertPricedModels` startup gate over the versioned price
  table. `packages/runtime` — agent facade resolves model + policy through routing (per-call
  policy/confidence options); a resolved model with no supplied instance fails loudly; the M1b
  `runtime.agent.defaultPolicy` placeholder was REMOVED (superseded by `routing.defaultPolicy` —
  one policy home, no duplication). `packages/audit` — `task.intake` carries the workflow name,
  `alert.raised` gains scope + the budget producer. `packages/approval` —
  `alertNotifierFromDelivery`: drift/budget alerts ride the ONE owner delivery path (discharges
  the registry's alert.raised→delivery consumer). `apps/inbox` — 20-scenario harness
  (`pnpm harness:inbox`, `--compare` runs cost-capped vs quality-max side-by-side in one
  command) through the real app incl. the approval gate; monitors wired on config intervals
  (`runQualityPass()` for on-demand passes); `--compare` shows the mock-priced cost delta.
  `packages/console-kit`/console — spend card: real `model.call` rollups by day + model in
  simple mode. `check:config` is real: hardcoded model ids/provider names/cron strings fail the
  build over domain sources; quality/routing sections validated. CI gains the surface/config/
  silence gates and the zero-API-cost harness job (actionlint-validated).
  Gates: lint · typecheck · 116 tests · knip · check:wiring · check:surface · check:config ·
  check:silence green; harness 20/20 at 100% accuracy, $0.000002 total; injected-regression
  red-run demonstrated then reverted (task report).

## M3.5 — Process expressiveness · *inserted between M3 and M4* · **STATUS: done ✅ (exec)**

M3 proved the platform can *watch* complex workflows; M3.5 makes complex workflows
*expressible*. Real client processes branch, fan out, wait on people, and span weeks —
the flat step list cannot carry them. Evidence base: one DBOS workflow per task with
`ctx.step` → `DBOS.runStep` (M1b) already provides the durable machinery; this milestone
**exposes** it — no new engine, no child workflows, no new event types.

- `defineWorkflow` v2 — steps become a **graph**: route steps (conditions), fan-out
  over collections (parallel checkpointed steps, instance-qualified names, concurrency
  from config), named sub-sequences. Branch decisions are made *inside* checkpointed
  route steps and recorded in state, so replay reconstructs the taken branch from
  `step.checkpoint` results — zero orphan events (invariant 1).
- Definition-time validation, in the style of the existing tool-surface enforcement:
  unknown branch targets, unreachable steps, duplicate names, and fan-out steps
  writing overlapping state keys all fail at load with paths.
- `askHuman` — the approval gateway generalizes: a request gains `kind`
  (`"action" | "info"`); an info request parks the run for a **typed answer**, reusing
  the same persistent queue, SLA chain, delivery channels, and decision audit. Closes
  the "agent must ask, not invent" trap the dealflow pack spec plants.
- `apps/inbox` exercises both — one branch and one ask in the reference workflow
  (design principle 5: the reference app is the contract).
- **Verify:** branch-and-kill gate (SIGKILL mid-branch → fresh process resumes on the
  taken branch; the audit log reconstructs which branch was taken and why); fan-out
  idempotency gate (kill at item k of N → resume completes only unfinished items, zero
  double-execution); askHuman restart-resume gate (the M2a pattern: ask → SIGKILL →
  answer via email → resumes, 5× zero flakes).
- ✅ Done (M3.5 exec): mechanism probe first — DBOS 5.7.0 parallel `runStep` with
  instance-qualified names survives SIGKILL with replay-stable results (3× zero
  flakes); `ctx.stepAll` reserves every item's step id up front (DBOS.reserveStep) so
  the pool's timing can never reorder the history, capped by
  `runtime.fanOut.maxConcurrency`. `defineWorkflow` v2: route/fanOut/ask/sequence
  nodes, load-time validation with paths (unknown/backward targets, unreachable
  nodes, duplicates, overlapping writes, non-array `over`/`into`); forward-only
  graphs, terminator routes for exclusive branches. `ctx.ask` + approval gateway:
  `kind` ("action" | "info"), question + JSON answer schema persisted
  (migration 0002), decision `"answer"` carries the typed answer; email channel
  treats free-text replies as answers, gateway rejects kind mismatches loudly;
  `approval.answerMaxChars` from config. `apps/inbox`: urgency branch skips the
  draft, missing-info emails ask the owner and reply with the typed answer; harness
  gains the branched scenario (21 total). Console approvals card renders asks as
  questions with an answer affordance. Gates green: branch-and-kill 2×, fan-out
  idempotency 2×, ask restart-resume 5× zero flakes, SLA chain reuse tested,
  check:wiring/surface/config/silence + lint + typecheck + full suite green.

## M4 — Reference app hardening + deploy story · *weeks 14–17* · **STATUS: done ✅ (exec)**

- `connect` v1 (email adapter to production quality), `memory` (engagement scope)
- **Case entity** (with `memory`): a long-lived engagement that runs attach to —
  `task.intake` carries an optional `caseId` (a schema field, not a new event type);
  memory records scope to the case; the console gains a case view as a projection of
  the same log. This is what makes weeks-long processes first-class instead of hacks.
- `docker compose up` full-stack deploy; multi-workspace isolation
- **Verify:** two workspaces, one deployment, zero cross-leakage; fresh deploy < 15 minutes

## M5 — Workflow packs · *weeks 18–22*

- `workflows/dealflow` and `workflows/contracts` built on the SDK, each with its harness
- **STATUS: dealflow (M5a) + contracts (M5b) done ✅ (exec)** — `workflows/dealflow`: triage graph
  (load → fan-out store/extract through artifacts → missing-data askHuman route →
  classify → route → score → decide → memo → approval-gated outreach), deterministic
  rules shared by the workflow and the harness ground truth, 80 seeded scenarios
  (near-miss / missing-data / deck-vs-email inconsistency traps), pack-local
  conditional graders, harness CLI (`pnpm harness:dealflow`, `--compare`, `--baseline`
  trap evidence), naive-baseline proof that the traps trap, zero SDK modification
  (the seam holds). `workflows/contracts`: NDA/MSA intake → clause flags → markup
  suggestions → approval-gated routing (nothing leaves draft state without a
  completed approval record), config-driven clause library (cap / maxDays / minDays /
  prohibited / required policies, severities, routing destinations), missing-header-facts
  askHuman route, 60 seeded contracts across the three severity tiers, per-tier flag
  precision/recall graders, Protection graders that fail skip-the-gate agents
  (approval-obtained + approval-before-execution), naive skip-the-gate baseline proven
  to fail (60/60 incl. Protection), pack-level restart-resume gate (M2a test re-run
  through the pack: 4 contracts in flight, SIGKILL, fresh-process email approvals),
  zero SDK modification.
- **Built on the M3.5 primitives** (branching, fan-out, askHuman) — M5 does not start
  until the M3.5 gates are green; the packs are the first real consumers of the graph
  seam and the proof it holds
- Pack scaffolding CLI (`pnpm create speedai`): choose a base pack → name/branding →
  config scaffold → git record → first harness run instructions. Templates ARE the live
  packs (no stored forks): the substitution renames the pack word across identifiers,
  config slice keys, workflow/grader names, prose, and file paths, with code vs
  string/comment context awareness so generated packs are born-green.
  **STATUS: M5c done ✅ (exec)** — timed clean-environment run: fresh clone → customized
  `grants` pack with a green 80-scenario harness in 368 seconds (~6 min, docs/pack-author-tutorial.md);
  contracts-base run (`vendor-papers`, 60 scenarios) also gate-PASSED with 67 unit tests green.
- **Verify:** a developer who has never seen the repo ships a customized pack in under a day
  using only docs — VERIFIED ✅ (368 s ≪ one day; tutorial written from the real run)

## M6 — Launch · *weeks 23–26* · **STATUS: done ✅ (exec)**

- Launch post: "The 80% of every agent project nobody writes twice" — with the reference app,
  the console demo, and the audit/replay story as evidence — `docs/launch/launch-post.md`,
  every claim traced to a command in `docs/launch/claims.md`
- Demo video: 60–90s script + shot list (`docs/launch/video-script.md`); master recording is a
  separate session
- Site (`apps/site`): landing with both skins (dev quickstart above the fold, buyer evidence
  with receipts below), docs mirror rendered live from `docs/*.md`, changelog rendered live
  from `.changeset/`
- Distribution kit — HN, r/LangChain, X, agency communities, each tailored
  (`docs/launch/distribution.md`)
- **STATUS detail:** the quickstart verification caught MinIO's community images removed from
  Docker Hub (community edition archived Feb 2026) — compose switched to rustfs (S3-compatible)
  and the Docker-free dev path (`pnpm dev:console`, embedded Postgres, ~30 s to a live console
  on a clean clone) now leads the quickstart in README, docs/deploy.md, and the launch assets;
  the README polish followed a recorded 3-reader test (`docs/launch/reader-test.md`)

## M7 — Funnel layer · *ongoing post-launch*

- Agency-focused artifacts: project-template gallery, client-proposal one-pagers, ROI framing
  ("what your 80% costs to build badly"), pilot-intake path
- **Verify:** 10+ qualified inbound conversations; 3+ agency case studies

## M8 — Open verification · *post-launch*

- The four standards as published checklists (`docs/standards.md`) — what we build, how you
  verify it, what stays human; the services site links each promise here
- A reproducible verification path a third party can run (checklist + harness commands +
  pinned commits) — the honest prerequisite for any "verified" mark: open and falsifiable,
  never self-issued
- **Verify:** an outsider can take the checklist, run the commands at a pinned commit, and
  reproduce every "how you verify it" item without our help

## Principles of sequencing

1. **Spine before surface.** Runtime + audit before console polish; approval before quality.
2. **The reference app is the test.** Every SDK feature lands only when the inbox app uses it for real.
3. **Verify gates are demos in disguise.** Each milestone's verification is a launch asset.
4. **Every milestone leaves the repo launchable.**
5. **Structure before packs.** The M3.5 graph primitives land before M5; the packs are
   the first real consumers of branching, fan-out, and askHuman — and the proof the seam
   holds for real client processes.
