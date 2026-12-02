# Speed AI — Final Plan (validated)

*Agent Operations Platform · SDK + Reference App · Dec 2026*

---

## 1. Product definition

**Speed AI is the agent operations platform: the 80% of every business agent application that
is identical across projects, built once, properly.** Builders (agencies, consultants) build the
20% — workflow logic, prompts, tools. Speed AI ships: durable runs, full auditability, quality
monitoring over time, a human approval gateway, cost controls, and an owner console with two
modes (simple for business owners, power for builders).

Deliverable = **SDK (9 packages) + reference app (`apps/inbox`, a complete deployable inbox
manager) + workflow packs** (dealflow, contracts; qa later).

## 2. Evidence base (researched Dec 2026, decisions trace to evidence)

| Evidence | Decision it drives |
|---|---|
| Vercel AI SDK: 19.8M weekly npm downloads; Mastra 1.4M; LangGraph.js 2.3M; the loop is solved | Don't own the loop; facade in `runtime/` over AI SDK `ToolLoopAgent` |
| AgentStack hands-on test (Oct 2026): Mastra stops silently after 5 steps, no warning; LangGraph `MemorySaver` resumes with **empty state, no error** after restart; AI SDK approval storage is DIY | Silent failure is the industry's default. Our invariants: every stop is a graded, audited event; restart-safe approval is a tested release gate |
| Benchmark space solved horizontally in 2026: Zapier AutomationBench (600 tasks), Microsoft Thinkingbox (507), CommerceAgentBench (107), CRM-Agent-Bench (555) | No public leaderboard product. Eval machinery repurposed as the `quality/` subsystem (harness + live sampling + drift watch) |
| Gap confirmed: no vertical benchmark touches fund ops / legal; no framework makes cost-per-task a first-class score | Verticals = workflow packs; cost = `routing` budgets + `audit` ledger rollups |
| DBOS Transact = durable step execution on Postgres, MIT, TS SDK | Adopt for `runtime/` — deletes the riskiest hand-built code (checkpointing) |
| Langfuse = self-hostable LLM observability (traces, scores, evals), TS SDK | Adopt as *projection*, never the spine (it is model-call-centric; our audit log is business-event-centric) |
| HumanLayer = OSS HITL delivery via Slack/email | Adopt for approval *delivery*; SLA/roles/escalation model stays ours |
| Stagehand/Playwright (TS), docling/UnPDF, VLMs, Whisper-class ASR, promptfoo (MIT), Nango, shadcn/TanStack | Adopt layer — see ledger |

## 3. Build / adopt ledger (~70% adopted, 30% built — the built 30% is the business)

| Build ourselves (differentiating) | Adopt (commodity) |
|---|---|
| Audit event schema + replay (the spine) | DBOS Transact — durable execution |
| Approval model: SLA, roles, escalation, attribution | HumanLayer — delivery channels |
| Quality: G/P/P graders, scenario harness runner, drift watch | Langfuse — trace projection + eval plumbing; promptfoo — CI runner; Autoevals — rubric judges |
| Routing policy engine (~300 lines TS) | Playwright + Stagehand — browser adapter |
| Memory: typed engagement records | docling/UnPDF, VLMs, ASR — extraction under `artifacts/` |
| `artifacts/` envelope: storage, refs, orchestration | Nango — integration breadth (later) |
| console-kit components (simple + power) | shadcn/ui, TanStack — UI primitives |
| Workflow packs + reference app | Vercel AI SDK — agent loop |

**Capability → shape map (no new "cores"):** multi-app workflows = core already (runtime+connect);
browser = `connect/browser` adapter; agent-app testing = `quality/` (core); QA agents = future
`workflows/qa` pack; memory = core (thin, ours); computer-use = **out of scope** (fragile, costly;
exposed only ever as an approval-gated tool, never a core); voice = future `connect/voice`
adapter + pack, deferred.

## 4. Architecture

### Monorepo

```
packages/                SDK — the control plane
  runtime/               DBOS-backed durable runs: intake, queue, checkpoints, retry, escalation
  audit/                 Append-only event log (the spine); replay; export; projections
  approval/              Gateway: SLA, roles, escalation, audit; delivery via HumanLayer + native
  quality/               Scenario harness (promptfoo runner), G/P/P graders, live sampling, drift
  routing/               Model routing policies, per-workspace budgets, versioned price tables
  memory/                Engagement-scoped typed records
  connect/               Adapters: email (IMAP/Graph), calendar, docs, webhook, browser (Stagehand)
  artifacts/             Content-addressed binary store (S3/MinIO/local) + extraction pipeline
  console-kit/           Embeddable console components, simple + power, white-label
apps/
  console/               Owner console (Next.js): simple + power modes
  inbox/                 REFERENCE APP: complete deployable inbox manager
  site/                  speedaitech.com
workflows/
  dealflow/              VC deal-flow triage pack (+ harness)
  contracts/             Legal first-pass review pack (+ harness)
  qa/                    (future) agent-QA pack on Stagehand
```

Dependency rule: `apps/*`, `workflows/*` → SDK packages; SDK packages never depend upward.
`connect/` and `artifacts/` behind interfaces; deployments enable only what they configure.

### Canonical data flow (in → out, fully wired)

```
INBOUND
  email/webhook/schedule/manual ──▶ connect adapter ──▶ runtime.intake
     → task row (workspace_id)          → audit: task.intake
     → attachments ──▶ artifacts.store  → audit: artifact.stored (content hash)

PROCESSING (single DB, N workspaces)
  runtime queue (DBOS) → checkpointed step → routing.pick (budget check) → model call
     → audit: model.call (tokens, USD, policy)
  → tool call → risk check → [requireApproval? → approval.request → suspend checkpoint
       → delivery (console/email/Slack) → approval.decision → resume with attribution]
  → artifact extraction → audit: artifact.extracted (input/output refs)
  → outbound action (send/update) → post-approval → audit: action.executed

OUTBOUND (all projections of the audit log — no second source of truth)
  console simple mode ◀── summary projections      console power mode ◀── full log/replay
  quality: sampler reads log → graders → audit: eval.verdict → drift monitor → alert.raised
  daily digest job → owner email                   cost rollups → spend cards
```

**Event registry (the no-orphan mechanism):** every event type is registered with its producer(s)
and consumer(s). CI test fails if: an event type has no consumer, a projection reads an event type
no producer emits, or a table column is never read/written. Wire-check is a test, not a review habit.

## 5. Engineering invariants (each maps to your directives → mechanism → CI gate)

| Directive | Mechanism | CI gate |
|---|---|---|
| Validate data flow in & out | Event registry with producer/consumer declarations; typed zod schemas at every boundary (intake, tool I/O, artifacts, API) | `pnpm check:wiring` — orphan/dangling detection |
| No dead/unwired/duplicated code | knip + ts-prune; single implementation per concern (projections read the log, never re-derive) | `pnpm check:dead` — zero unused exports; duplication threshold |
| No magic numbers / hardcoded values | Every threshold (SLA minutes, sampling rate, retry counts, budgets, prices, model IDs) in typed zod config: defaults per package → env for secrets/DSNs only → workspace overrides → per-workflow overrides. Validated at load; eslint `no-magic-numbers` on domain dirs | `pnpm check:config` — schema validation + lint |
| Frontend fully expresses backend | One source of truth: event schema + typed RPC → generated console types. Every audit event type must surface in ≥1 console projection or be explicitly whitelisted internal-only | `pnpm check:surface` — event→UI coverage report |
| No silent failures/progress | pino structured logs (workspace/task/run IDs on every line); empty catch banned; every retry, escalation, failure, SLA breach = audit event + console-visible + alertable; worker heartbeats; health endpoints | `pnpm check:silence` — lint rules; e2e: induced failures must produce visible events |
| Maximize effectiveness & efficiency | Routing budgets enforced pre-call; harness cost regression check in CI; deterministic replay for dev harness (no re-spend); batch DB ops; N+1 lint | CI fails on cost-per-scenario regression > threshold |

## 6. Roadmap (verified at every gate; each gate doubles as a launch asset)

**M0 — Repo + positioning** *(week 1, current)*
Docs (done), MIT, scaffold: pnpm workspaces, TS strict, changesets, eslint with the invariant
lint rules from day one, `check:*` script stubs. ✓ Docs reviewed clean of legacy concepts.

**M1 — Spine** *(weeks 2–5)*
`runtime` on DBOS + `audit` event log + replay. `apps/inbox` v0: email intake → triage → run
history JSON. Config system from day one (all thresholds typed).
**Verify:** kill worker mid-run → resumes from checkpoint; audit log reconstructs run; zero
magic numbers (config audit passes); `check:wiring` green.

**M2 — Approval + console v1** *(weeks 6–9)*
`approval` (persistent queue, HumanLayer email/Slack delivery, SLA/escalation). Console v1:
simple (queue, approvals, digest) + power (run history, replay) on the same projections.
**Verify:** approve from email in a fresh process after worker restart; zero-context owner
completes an approval unaided; every event type surfaces in console (`check:surface`).

**M3 — Quality + cost** *(weeks 10–13)*
`quality` (promptfoo runner, G/P/P graders, live sampling, drift alerts), `routing` (policies,
budgets). Inbox harness: 20 seeded scenarios, deterministic graders.
**Verify:** CI fails on harness regression AND on cost-per-scenario regression; sampled accuracy
+ spend visible in simple mode.

**M4 — Artifacts + deploy** *(weeks 14–17)*
`artifacts` (content-addressed store, PDF/image/audio extraction via docling sidecar + VLM/ASR
through routing), `connect` email to production quality, `memory`, multi-workspace isolation,
`docker compose up` full stack.
**Verify:** receipt-image task end-to-end (artifact hash in audit, extraction graded); two
workspaces, zero cross-leakage; fresh deploy < 15 min.

**M5 — Workflow packs** *(weeks 18–22)*
`workflows/dealflow` + `workflows/contracts` on the SDK with harnesses; `pnpm create speedai`
scaffold CLI.
**Verify:** a dev who never saw the repo ships a customized pack in < 1 day using docs only.

**M6 — Launch** *(weeks 23–26)*
Launch post: "The 80% of every agent project nobody writes twice" — evidence: reference app,
console demo, audit/replay, harness numbers. Demo video: owner approves via email; power-mode
replay of the same action. Channels: HN, r/LangChain, TS/AI X, agency communities.
**Verify:** 500 stars launch week; weekly iteration 8 weeks.

**M7 — Funnel** *(ongoing)*
Agency artifacts: template gallery, proposal one-pagers, ROI framing, pilot intake.
**Verify:** 10+ qualified inbound; 3+ agency case studies.

**Standalone-repo policy:** none now. Exception clause: extract a module as its own repo only
after launch-evidence of independent demand (likely candidate: approval gateway).

## 7. Config & settings policy (normative)

- Secrets/DSNs → env vars only. Everything else → typed config (zod): package defaults →
  deployment config → workspace overrides → workflow overrides. Precedence explicit, validated at load.
- No threshold may appear inline in code: SLAs, retry counts, sampling rates, budgets, prices,
  model IDs, cron expressions — all config.
- Versioned price tables ship with releases so historical cost reports stay truthful.

## 8. Risks & mitigations

| Risk | Mitigation |
|---|---|
| DBOS/Langfuse/HumanLayer churn or pivot | All behind thin interfaces; swappable without touching workflows |
| "80% is done" over-promise | Reference app is the contract — every SDK feature lands only when inbox app uses it |
| Scope death | Cut-line after M2: SDK slice + reference app + console stands alone |
| Agency complexity fear | Boring infra only (Postgres, docker compose); no exotic dependencies |
| Funnel noise vs dev stars | Two skins on site; separate CTAs; console is the buyer artifact, SDK the dev artifact |

## 9. Immediate next actions (build mode)

1. Scaffold: pnpm workspaces, TS strict, eslint + invariant lint rules, changesets, MIT
2. `audit` event schema + registry (spine first — everything hangs off it)
3. `runtime` on DBOS with kill-the-worker test as the first integration test
