<div align="center">

# Speed AI

**The agent operations platform.**
**Everything an agent app needs after the agent works.**

[Website](https://speedaitech.com) · [Docs](./docs) · [Quickstart](#quickstart)

> **Running a business, not building agents?** We build production-ready AI systems for
> legal and professional-services teams on this platform — see
> [speedaitech.com](https://speedaitech.com) and the
> [four standards as published checklists](./docs/standards.md).

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-blue.svg)](https://www.typescriptlang.org/)
[![Status: Early build in public](https://img.shields.io/badge/status-early%20build%20in%20public-orange.svg)](./docs/roadmap.md)

</div>

---

Agent frameworks give you a loop. Your client gives you a deadline.

Between "the agent works in my terminal" and "a business owner runs this on their company's
inbox" sits the 80% that every builder rewrites badly on every project: durable task runs,
progress monitoring, quality tracking over time, a full audit trail, and a human approval
gateway for the actions that matter. **Speed AI is that 80%, done once, done properly.**

**You build the 20%** — the workflow logic, prompts, and tools specific to your client.
**Speed AI ships the rest:**

| You get, out of the box | What your client asks that it answers |
|---|---|
| Durable runs: intake → queue → checkpointed execution → retry → escalation | "Is it actually processing my inbox right now?" |
| Progress monitoring | "What did it do today? What's waiting? What's stuck?" |
| Quality monitoring — sampled scoring of live runs, drift alerts, accuracy over time | "Is it getting things right this month, not just on demo day?" |
| Full auditability — every input, decision, and tool call, replayable | "Show me exactly why it sent that email." |
| Human approval gateway — inbox, email/Slack approvals, roles, SLAs | "Nothing leaves without my sign-off." |
| Cost controls — budgets, routing, per-workspace spend | "What did this cost me in October?" |

## Built for the people who ship agent apps for a living

Speed AI is designed for **agencies, consultants, and freelance engineers** building agent
applications for business clients:

- **Multi-tenant by default** — one deployment, many client workspaces, isolated audit trails
- **One-command deploy** — `docker compose up`, hand the keys to the client, move to the next project
- **Client-facing approvals** — the non-technical owner approves via email or Slack without ever logging in
- **Workflow packs** — productized starting points (deal-flow triage, contract review) that ship with their own quality harness and are yours to customize and resell

The **owner console** speaks both languages: *simple mode* for the business owner
("12 emails awaiting your approval, 2 flagged urgent, 97% handled correctly this month"),
*power mode* for you — traces, replay, eval runs, routing overrides, audit explorer.

## What's in the box

```
packages/                SDK — the control plane
  runtime/               Durable runs: intake, queue, checkpoints, retry, escalation
  audit/                 Append-only event log — replayable, exportable
  approval/              Approval gateway + delivery (inbox, email, Slack), roles, SLAs
  quality/               Eval engine: sampled scoring of live runs, drift alerts
  routing/               Model routing + cost budgets per workspace
  memory/                Engagement-scoped persistent state
  connect/               Integration adapters: email, calendar, CRM, documents
  artifacts/             Content-addressed artifact store — extraction pipeline
  console-kit/           Console primitives — simple and power modes

apps/
  console/               The owner console (simple + power modes)
  inbox/                 REFERENCE APP — a complete, deployable inbox manager
  scan/                  Ground Truth Review — the stateless scan funnel (app.speedaitech.com/scan)
  site/                  Platform site + docs mirror (docs.speedaitech.com)
  marketing/             The services site — speedaitech.com (deploy: apps/marketing/deploy.md)

workflows/               Workflow packs, each with its own quality harness
  dealflow/              VC deal-flow triage
  contracts/             Legal first-pass contract review
```

The **reference app** is the proof: a real inbox-manager application built entirely on the SDK —
deploy it, connect an inbox, and watch the owner console work. It is the template your next
client project starts from.

## Quickstart

No Docker needed for the demo — the dev stack boots its own embedded Postgres
and runs entirely locally at zero API cost ([deploy details](./docs/deploy.md)):

```bash
git clone https://github.com/ethanhanguyen/speedai.git && cd speedai
pnpm install
pnpm dev:console             # embedded Postgres + inbox reference app + console
```

When it's up, open the printed console URL (default `http://localhost:3100`)
and you'll see the inbox reference app working against its seeded inbox: runs
processing, approvals waiting (approve one by replying to the email it sent
you), and the audit trail behind every card.

For a production-shaped deployment (console + worker + Postgres + S3-compatible
artifact storage as containers):

```bash
cp .env.example .env          # fill in the passwords/secrets
docker compose up -d --build
```

```bash
pnpm create speedai           # scaffold a customized workflow pack (~6 min, timed)
```

> **Built in public, MIT.** Every number we publish traces to a command in this
> repo — see the [claim trace](./docs/launch/claims.md). Start with the
> [authoring tutorial](./docs/pack-author-tutorial.md) (ship a customized pack
> in under a day) or the [roadmap](./docs/roadmap.md) for what ships next.

## Documentation

| Doc | Contents |
|---|---|
| [Vision & positioning](./docs/vision.md) | The 80% problem, who builds on Speed AI, what success means |
| [Architecture](./docs/architecture.md) | System shape, the durable-execution decision, multi-tenancy, data model |
| [Modules](./docs/modules.md) | Specs: runtime, audit, approval, quality, routing, memory, connect, console-kit |
| [Standards checklists](./docs/standards.md) | The four production standards as checklists — what we build, how you verify it, what stays human |
| [Ground Truth Review rubric](./docs/scan-rubric.md) | The published scoring rubric — questions, weights, caps, and the full sensitivity flip-map ([rubric-sensitivity.md](./docs/rubric-sensitivity.md)) |
| [Workflows](./docs/workflows.md) | Workflow packs and their quality harnesses |
| [Roadmap](./docs/roadmap.md) | Milestones, cut-lines, current status |
| [Launch](./docs/launch/launch-post.md) | The launch post — every claim traced to a command |
| [Pack tutorial](./docs/pack-author-tutorial.md) | Ship a customized workflow pack in under a day (timed) |

## License

MIT. See [LICENSE](LICENSE).
