# Distribution kit — M6

Each piece is written for its channel. Rule shared with
`docs/plans/proof-content-plan.md` §Standing rules: no number appears here
that isn't in `docs/launch/claims.md` with a command behind it; synthetic data
disclosed; "the test is in the repo" closes every asset.

> Posting is a human act — these are drafts to post from the project accounts.

## 1. Hacker News (Show HN)

**Title:** Show HN: We SIGKILL our agent worker mid-approval on every release

We built an agent-operations platform and the launch test is violent: kill the
worker with SIGKILL in the middle of a run — mid-approval, even — restart it
in a fresh process, and require that the run resumes from its last checkpoint
and that the audit log alone reconstructs everything that happened. It has
passed 5 consecutive runs with zero flakes. The test is in the repo.

The observation behind the project: agent frameworks solve the loop (they're
great at it), but the 80% of an agent *application* that every builder rewrites
badly on every project is operational — durable runs, an append-only audit
trail you can replay, human approvals with SLAs and escalation, quality
monitoring over time, cost budgets. We shipped that 80% as a TypeScript SDK
(DBOS Transact for durable execution, Postgres for the audit spine, Vercel AI
SDK for the model layer) plus a complete reference app — an inbox manager —
that exercises all of it, including approvals the owner completes by replying
to an email.

Everything runs locally from one command — `pnpm dev:console` boots the
embedded Postgres, the reference app, and the owner console with no Docker and
zero API cost. For production, the same stack deploys as containers. Two
workflow packs (VC deal-flow
triage, legal first-pass contract review) ship with their own seeded harnesses:
the dealflow harness runs 80 scenarios at 100.0% accuracy for $0.000020 per
scenario — on a mock model, so CI costs nothing. The scenarios are synthetic
and we disclose that everywhere; they're deterministic from seed so you can
re-run them.

The honest limitations: harness data is synthetic, not live client traffic;
this is self-hosted (you own Postgres), not a SaaS; CI exercises the mock
model path.

Repo: https://github.com/ethanhanguyen/speedai (MIT)
Claim-by-claim receipts: docs/launch/claims.md in the repo.

## 2. r/LangChain

**Title:** I keep rewriting the same 80% of every agent app, so I built it once (durable runs + audit + approvals + evals), MIT

Most threads here are about the agent loop — routing, tools, memory. The part
that keeps burning me on client work is everything *around* the loop:
- the run that dies at step 5 and nobody notices
- the client asking "why did it send that email" and me grepping logs
- approvals as a DIY API call instead of an operation (who, via what channel,
  within what SLA, escalating to whom)
- evals as a dev-time notebook instead of a live quality number with drift alerts

So I built that layer once, as a TypeScript SDK + a complete reference app (an
inbox manager the client owner operates from simple mode; approvals arrive by
email and are answered by reply). Durable execution is DBOS Transact; the audit
spine is an append-only Postgres log that every console view is a projection of
— the replay player re-executes a historical run from the log alone.

The test I'm proudest of: SIGKILL the worker mid-approval, restart in a fresh
process, the run resumes from the checkpoint and the owner's email approval
still lands and completes the run — 5× zero flakes. Two workflow packs ship
with seeded harnesses (80 + 60 scenarios, deterministic graders, cost capture;
mock model so CI is free — the dealflow pack runs $0.000020/scenario at 100.0%).

Synthetic data, disclosed. Self-hosted — `pnpm dev:console` boots the whole
demo stack locally, no Docker, zero API cost. MIT.
Repo + receipts: https://github.com/ethanhanguyen/speedai — docs/launch/claims.md

## 3. X thread

**1/**
Every agent project rewrites the same 80%: durable runs, audit, approvals, quality monitoring, cost control. Badly, every time.

We wrote it once. MIT, TypeScript, self-hosted.

The proof isn't a demo. It's a kill switch. 🧵

**2/**
The test: SIGKILL the worker mid-approval.
Restart in a fresh process.
The run must resume from its last checkpoint, and the audit log alone must reconstruct everything.

5× runs. Zero flakes. The test is in the repo.

**3/**
The owner approves by replying to an email. No login. The decision is attributed and audited.

Then we replay the entire run in power mode — from the log alone. Same log answers "why did it send that email."

**4/**
Two workflow packs ship with their own harnesses:
• deal-flow: 80 scenarios, 100.0% accuracy, $0.000020/scenario
• contracts: 60 contracts, per-tier precision/recall, protection graders that fail skip-the-gate agents

Mock model → CI costs $0.00. Synthetic data, disclosed.

**5/**
One command boots the demo stack locally — embedded Postgres, worker, console, no Docker, zero API cost:
`pnpm install && pnpm dev:console`

The 80% is done. You build the 20% your client actually pays for.

https://github.com/ethanhanguyen/speedai

## 4. Agency communities (Slacks / indie consultants)

**Subject: the part of agent projects you keep re-billing for**

If you build agent apps for clients, you already know the 80% that isn't the
agent: durable runs that survive a crash, an audit trail the client's auditor
can export, approvals the non-technical owner completes from email, a quality
number you can show at the monthly review, per-workspace cost budgets.

Speed AI is that 80%, MIT and self-hosted: one command (`pnpm dev:console`)
boots the demo stack locally — embedded Postgres, the inbox reference app, and
a white-label console (no Speed AI branding reaches your client) — multiple
isolated client workspaces per production deployment, and workflow packs —
deal-flow triage, contract first-pass review — that you customize and resell.
The pack tutorial's timed run: a customized pack shipped from a clean clone in
368 seconds.

Every claim traces to a command in the repo (docs/launch/claims.md). The
scenario data is synthetic and disclosed. You host it; you own the client
relationship.

https://github.com/ethanhanguyen/speedai
