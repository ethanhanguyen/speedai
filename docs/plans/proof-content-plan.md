# Proof-Content Launch Wave — Working Plan

*Speed AI · turning the verify gates into public content · Dec 2026*

> **Goal:** convert the repo's already-passing verify gates into a public, evidence-first content
> wave that reaches two audiences — **business leaders / agency owners** (buyers) and **engineers**
> (builders) — and produces qualified inbound conversations, before the M6 launch.
>
> **Prime directive:** every claim on screen or in print is a real, reproducible output of this
> repo, with versions and dates pinned. No claim without a receipt.

**Status legend:** ☐ todo · ◐ in progress · ✅ done · ✂ cut (with reason noted)

---

## Phase 0 — Evidence hardening *(everything else depends on this)*

**Milestone C0 — Make the receipts real and permanent.** Re-run every gate many times, capture
the numbers, and commit them to the repo so every later asset can cite a permanent source.

- [ ] **0.1 — Re-run the M1b kill-the-worker gate 10×.** SIGKILL mid-step → fresh process →
  resume from checkpoint. Record per run: pass/fail, resume time, checkpoint count.
- [ ] **0.2 — Re-run the M2a restart-resume gate 10×.** SIGKILL **mid-approval** → owner
  approves via email in a fresh process → run completes, decision audited. Same fields.
- [ ] **0.3 — Record both tables** in a new `docs/chaos-tests.md` (or extend the roadmap):
  run count, pass rate, mean resume time, date, commit hash. Commit hash must match the
  version cited in every published asset.
- [ ] **0.4 — Publish a reproducible chaos-test entry point.** Either a script
  (`pnpm chaos:kill` / `chaos:approval`) or a documented path to the existing e2e tests, so
  anyone can reproduce the tables. A test anyone can run is unfalsifiable marketing.
- [ ] **0.5 — Re-verify the framework-failure claims against *current* versions.** Re-run the
  Oct 2026 AgentStack findings (Mastra silent stop after 5 steps; LangGraph `MemorySaver`
  empty-state resume; AI SDK approval DIY) on the versions current at publication date.
  **If any framework fixed it, the asset says so.** Acknowledging a fix builds credibility;
  missing one destroys it.
- [ ] **0.6 — Fact pack (single source of truth for all assets).** One file (private or
  `docs/fact-pack.md`) holding: npm weekly download counts with fetch date (AI SDK ~19.8M,
  Mastra ~1.4M, LangGraph.js ~2.3M), DBOS version, Postgres/LibSQL, MIT, docker-compose,
  framework versions tested, commit hashes. Every published number is copied from here.
- [ ] **0.7 — Honesty inventory.** Write down what is simulated: seeded fixture inbox, synthetic
  email, mock model in CI. This list goes *into* the assets ("the inbox is synthetic and
  disclosed") — the disclosure is part of the brand.

**Exit gate:** `docs/chaos-tests.md` committed with 10× tables; repro path works from a clean
clone; fact pack complete.

---

## Phase 1 — Flagship video *(the master asset; all others are cut from it)*

**Milestone C1 — "We kill our own product on every release" (90–120s).**

- [ ] **1.1 — Set up recording.** OBS or Screen Studio; terminal at large font, 2× zoom;
  phone or second window for the owner email; console in a clean browser profile (no dev
  clutter). One master recording session, many derivatives.
- [ ] **1.2 — Script beats (in order):**
  1. Hook (3s, on screen): "Every release, we kill our own agent mid-approval. On purpose."
  2. Live state: console shows the queue, a real approval pending.
  3. The kill: `kill -9` on the worker — PID, timestamp, terminal visible.
  4. The restart: fresh process boots; run resumes from the last checkpoint.
  5. The human moment: owner's email arrives; approve **from the email**; decision audited.
  6. The proof: power-mode replay walks the full arc from one audit log.
  7. End card (5s): "5 runs × 10 … 0 flakes. The test is in the repo. Run it." + repo URL.
- [ ] **1.3 — Three-pane discipline:** business viewers read the email pane; engineers read the
  terminal. No pane may contradict the narration.
- [ ] **1.4 — Captions burned in** (most LinkedIn/social views are muted).
- [ ] **1.5 — Record the 10× table on camera or as a cutaway** — the numbers from C0 appear
  in the video, not just next to it.
- [ ] **1.6 — Disclose the synthetic inbox** in a caption/footnote, from the 0.7 inventory.
- [ ] **1.7 — Export:** master 16:9 (site/blog) + 1:1 and 9:16 cuts for social.

**Exit gate:** video passes the "zero-context owner test" on a non-technical viewer: they can
say back what happened and why it matters.

---

## Phase 2 — Failure-gallery shorts *(highest-exposure assets)*

**Milestone C2 — Three 45–60s shorts, one recorded failure each.**

- [ ] **2.1 — Short A: the silent stop.** Current-version Mastra halts after ~5 steps with no
  error, no log. Screen-recorded, version + date on screen.
- [ ] **2.2 — Short B: the empty-state resume.** LangGraph `MemorySaver` restarts with empty
  state and no error. Same discipline.
- [ ] **2.3 — Short C: the same crash in Speed AI.** Identical kill, opposite outcome:
  checkpoint resume, audited approval, replay. Ends on the same line every time:
  *"the test is in the repo — run it yourself."*
- [ ] **2.4 — Every short carries:** framework name + version, test date, and what the failure
  costs in business terms (one line: "every approved action after the crash is gone").
- [ ] **2.5 — Tone rule:** document the failure, don't attack the framework. These are
  engineering observations with receipts, and any fixed behavior is acknowledged on screen.

**Exit gate:** each short has a matching entry in the fact pack (version, date, behavior, link
to reproduction).

---

## Phase 3 — The written receipt

**Milestone C3 — One long-form post, two doorways (business up top, engineering below).**

- [ ] **3.1 — Title candidates (pick one):**
  - "Your AI agent lost its work at step 5 and didn't tell anyone"
  - "The $0 test that would have caught your AI agent's worst outage"
  - "We kill our agent platform on every release. Here's what we find."
- [ ] **3.2 — Structure:**
  1. The business failure in owner terms (lost approvals, breached SLAs, "the system said
     everything was fine").
  2. What we found testing three frameworks — versions, dates, exact behavior (the C0/C2 data).
  3. What surviving a restart looks like — embed the flagship video.
  4. Engineering appendix: the audit-log spine, `check:*` gates, DBOS checkpoints, the
     10× tables, repro instructions.
  5. CTA per persona: business owner → "see it approve from email"; engineer → repo + chaos script.
- [ ] **3.3 — HN version leads with the test, not the product** ("Show HN: we SIGKILL our agent
  worker mid-approval on every release"). Product mention stays secondary in the text.
- [ ] **3.4 — LinkedIn version cut to the top ~40%** + flagship video attached.
- [ ] **3.5 — Every number in the post traces to the fact pack.** No adjectives that can't be
  replaced by a number.
- [ ] **3.6 — Blog post lives on speedaitech.com** (or the repo) with a canonical URL the social
  posts link back to.

**Exit gate:** someone who reads only the first three paragraphs can repeat the core claim and
the evidence; someone who reads the appendix can reproduce everything.

---

## Phase 4 — Business-leader one-pager

**Milestone C4 — "What happens when the server restarts mid-approval" (PDF, 1 page).**

- [ ] **4.1 — Contents:** three recorded failure modes; the cost of each in business terms
  (lost approved actions, SLA breaches, hours of forensics — framed via the audit log, not
  tokens); what the owner sees instead (email approval, replay, monthly quality number).
- [ ] **4.2 — White-label-ready** (no Speed AI branding requirement in the layout) so agencies
  can hand it to clients.
- [ ] **4.3 — Footer cites the repo chaos tests** with the commit hash.

**Exit gate:** an agency owner can forward it to a client without editing.

---

## Phase 5 — Distribution wave *(one coordinated 2-week sequence)*

**Milestone C5 — Publish in the right order, in the right channels.**

- [ ] **5.1 — Day 0:** repo lands the chaos-test script + `docs/chaos-tests.md` (from C0).
  Nothing publishes before the receipts are in the repo.
- [ ] **5.2 — Day 1:** flagship video on X + LinkedIn, build-in-public framing; X thread version
  (kill → restart → approval → replay, one clip per beat).
- [ ] **5.3 — Days 3–5:** failure-gallery shorts A/B/C staggered, one per day.
- [ ] **5.4 — Day 5–8:** written receipt on HN (**Tuesday or Wednesday, US morning**) + canonical
  blog post. Engage every comment; link the tables, not the homepage.
- [ ] **5.5 — Week 2:** one-pager into agency communities and AI-agency Slacks; direct outreach to
  agency owners with the PDF attached. r/LangChain and TS/AI X get the engineering framing.
- [ ] **5.6 — Repurpose pass:** 3 vertical clips from the flagship, the 10× table as an image
  post, quote cards from the written post.
- [ ] **5.7 — Sequencing rule:** no launch announcement, no landing page, no paid ads. This wave
  is a proof drop; the launch narrative waits for design-partner numbers.

**Exit gate:** full wave published; each asset links back to the canonical post and the repo.

---

## Phase 6 — Measure and decide

**Milestone C6 — Honest metrics, then a go/no-go on the next wave.**

- [ ] **6.1 — Track per asset:** views, watch-through (target >50% on the flagship), saves/shares,
  replies from business titles vs. engineers.
- [ ] **6.2 — Track the receipt metric:** ≥3 people actually running the chaos script
  (issues/discussions/DMs). This is the metric that proves the content worked; stars are a bonus.
- [ ] **6.3 — Track qualified inbound:** 5+ conversations (agency or in-house pod) referencing the
  content. Log source per conversation for the M7 funnel baseline.
- [ ] **6.4 — Retro:** which asset produced which conversation → decides whether the next wave is
  more failure-gallery shorts, a second proof (multi-workspace isolation), or straight into
  design-partner pilots.

**Exit gate:** decision recorded — next wave chosen on evidence, not enthusiasm.

---

## Progress tracker

| # | Milestone | Deliverable | Status | Notes |
|---|---|---|---|---|
| C0 | Evidence hardening | `docs/chaos-tests.md` + repro script + fact pack | ☐ | blocks everything |
| C1 | Flagship video | 90–120s master + social cuts | ☐ | one recording session |
| C2 | Failure gallery | 3 shorts w/ versions + dates | ☐ | re-verify before recording |
| C3 | Written receipt | HN post + blog + LinkedIn cut | ☐ | numbers from fact pack only |
| C4 | One-pager | white-label PDF | ☐ | agency-forwardable |
| C5 | Distribution | 2-week publish sequence | ☐ | no launch framing |
| C6 | Measure + decide | metrics + retro decision | ☐ | receipt metric is primary |

## Standing rules (apply to every asset)

1. **Receipts first:** no number appears publicly that isn't in the fact pack with a date.
2. **Versions and dates on screen** for every framework comparison.
3. **Acknowledge fixes** — if a competitor solved a failure mode, say so in the same breath.
4. **Synthetic data disclosed** — seeded fixtures, never a real client's data.
5. **Business framing first, engineering proof below** — owners read pane 2, engineers read pane 1.
6. **"The test is in the repo"** ends every asset; reproducibility is the marketing.
7. **Cut lines preserved:** no launch page, no paid ads, no SaaS talk, no chat/browser features —
   the wave sells the moat (audit spine + approval + restart safety), nothing else.
