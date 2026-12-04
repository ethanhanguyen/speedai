# The four standards — published checklists

The services site promises: *"Each standard has a published checklist — what we build, how
you verify it, what stays human."* This is that document. Every item below is verifiable
against code in this repo, the same way every public claim traces to a command
([claims.md](./launch/claims.md)).

If a system can't meet all four, we don't call it production-ready — and we don't sell it
as finished.

---

<a id="standard-01"></a>
## 01 — You can always see why

**The standard:** the system keeps a complete, readable record of what it did, why, and on
whose instruction. Ask "why did it send that email" and you get the actual answer — the
input, the decision, the steps — not a shrug.

**What we build**

- An append-only event log per workspace: intake, model call, tool call, approval
  request/decision, eval verdict, config change, escalation
- Replay: any run re-executed step-by-step from its log alone
- Export: per-workspace, per-time-range — the artifact you hand an accountant or auditor
- One log, no parallel state: the console views, quality scoring, and cost rollups are all
  projections of the same event log

**How you verify it**

- Read the writer: `packages/audit/src/writer.ts` — append-only; there is no update or
  delete path
- Replay from the log alone: `pnpm check:surface` (console-kit surface check) exercises
  the replay player against a historical run
- Kill test: a run SIGKILLed mid-flight resumes from its last checkpoint, and the audit
  log alone reconstructs what happened — runtime kill/resume gate, 5× zero flakes on every
  release
- Export path: `packages/audit/src/export.ts` — the compliance-conversation artifact

**What stays human:** the record exists so you stay the final interpreter. Nothing happens
in your business that only the software understands.

**Failure mode it kills:** "why did it do that?" asked with nothing to show.

---

<a id="standard-02"></a>
## 02 — Nothing consequential happens without you

**The standard:** the system drafts, sorts, prepares, and flags. Anything that acts on the
outside world — sends, spends, commits, deletes — waits for your sign-off. If it's unsure,
it asks you instead of guessing.

**What we build**

- Tools declare `requireApproval` with a risk level and policy — the gate is an operation,
  not a flag
- Suspended steps park in a persistent queue (DB-backed), not memory
- Delivery where the owner already is: console approval inbox + email/Slack deep links —
  approve by reply
- SLAs and escalation: unanswered requests age out up a chain
- Roles: per-workspace approver roles; every decision carries actor, timestamp, and any
  edits — and lands on the standard-01 log
- Typed questions: an info-kind request collects a typed answer through the same queue,
  SLA chain, delivery, and audit as an approve/reject

**How you verify it**

- Read the gateway: `packages/approval/src/gateway.ts`
- Restart-safe resume: the M2a/M3.5 restart-resume gates (ask restart-resume 5× zero
  flakes) — an approval pending across a restart never silently fires or silently drops
- End-to-end: the inbox reference app ships approve-by-reply-email with attributed,
  audited decisions out of the box

**What stays human:** every judgment call that matters is yours. The system's job is to
make those calls easy — not to make them for you.

**Failure mode it kills:** "the agent emailed the client and nobody approved it."

---

<a id="standard-03"></a>
## 03 — It stays right — or you hear it first

**The standard:** sampled work is checked continuously — still accurate, still following
your rules, still drifting? If quality moves the wrong way, you hear it with the evidence
before your clients notice.

**What we build**

- A seeded scenario harness per workflow, run in dev and CI — every pack ships with its own
- Live sampling: a configurable sample of production runs scored against the same graders
- Drift alerts on accuracy and cost trendlines, delivered to the owner with the evidence
- G/P/P grading: Goal (output vs ground truth), Process (trajectory), Protection (side
  effects + approvals actually obtained)
- LLM-as-judge only in rubric tiers, pinned and disclosed; deterministic checks everywhere
  else

**How you verify it**

- Read the engine: `packages/quality/src` (graders, sampler, drift)
- Run the harnesses yourself, no API key needed: `pnpm harness:dealflow` (80 scenarios)
  and `pnpm harness:contracts` (60 contracts) — gate PASSED or CI fails, $0 model cost
- Your thresholds are yours: defined in writing at kickoff; the alert carries the evidence,
  not a verdict you have to take on faith

**What stays human:** standards are yours. We measure against what you consider right — and
if we miss the mark, fixing it is our work, not an upsell.

**Failure mode it kills:** "it worked at launch and quietly got worse when the model
updated."

---

<a id="standard-04"></a>
## 04 — It only touches what it should

**The standard:** an agent gets access to what its job requires — nothing more. Hard rules
define what it may and may not do, and it works inside a contained environment, so a
mistake or a malicious instruction can't reach the rest of your business.

**What we build**

- Least access: every integration adapter declares its capabilities and auth shape; a
  deployment enables only what it configures (v1: email, calendar, document store, webhook)
- Hard rules: consequential abilities exist only behind declared approval policy
  (standard 02) — the fence and the gate are the same system
- Containment: per-workspace isolation by the tenancy rule — audit, memory, artifacts, and
  runs are all workspace-scoped
- Cost containment: per-workspace budgets with hard caps that stop runs and soft caps that
  alert (`packages/routing`)
- Trick attempts — through an email, an attachment, a link — hit the rules, are logged on
  the standard-01 event log, and come to your attention

**How you verify it**

- Read the capability declarations: `packages/connect/src` — what an adapter may do is
  declared, not implied
- Read the budget enforcement: `packages/routing/src` — hard caps stop runs
- Tenancy: workspace-isolation is pinned by tests across memory, artifacts, and audit
- The fence is reviewable: enabling or disabling an integration is configuration you can
  read and change anytime — it's your fence

**What stays human:** trust is verified, not granted. You can review the fence anytime —
and change it, because it's your fence.

**Failure mode it kills:** "the agent reached the rest of the business."

---

## How this document stays true

- The claims rule applies here too: any figure or behavioral claim traces to a command run
  in this repo at a pinned commit — [claims.md](./launch/claims.md)
- These checklists describe the platform we build on, not aspirations: where a milestone is
  still in flight, [roadmap.md](./roadmap.md) is the source of truth for status
- If a system can't meet all four, we don't call it production-ready — the definition of
  done is public so you can hold us to it
