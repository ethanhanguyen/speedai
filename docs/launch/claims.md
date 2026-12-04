# Launch-post claim trace — M6

Rule (shared with `docs/plans/proof-content-plan.md` §Standing rules 1/4/6):
every public claim traces to a command run in this repo at the pinned commit,
and synthetic data is disclosed wherever the claim touches it.

| Claim (as published) | Producing command / source | Verified in this session |
|---|---|---|
| deal-flow harness: 80 scenarios, 100.0% accuracy, $0.001624 total, $0.000020 per scenario, gate PASSED | `pnpm harness:dealflow` | ✅ 2026-12-03, output captured in the M6 task report |
| contracts harness: 60 contracts, 100.0% accuracy, $0.000000 total (deterministic rules path), gate PASSED, per-tier precision/recall | `pnpm harness:contracts` | ✅ 2026-12-03, output captured in the M6 task report |
| CI costs $0.00 (mock model) | `.github/workflows/ci.yml` harness job; `pnpm harness:*` exit 0 | ✅ harness runs above completed with no network model calls (mock model via config) |
| SIGKILL mid-run → resume from last checkpoint, 5× zero flakes; audit log alone reconstructs the run | `pnpm test` · packages/runtime kill/resume gate (commit `b7f60c9`) | ✅ via full suite run in this session |
| Owner approves by replying to email; decision attributed + audited; restart-safe | M2a/M3.5 restart-resume gates (ask restart-resume 5× zero flakes, roadmap M3.5) | ✅ via full suite |
| Power-mode replay reconstructs a historical run from the log alone | M2b replay player; `check:surface` green | ✅ via full suite + check:surface |
| Quickstart works on a clean clone — `pnpm dev:console` boots embedded Postgres + inbox app + console, no Docker, live at `http://localhost:3100` in ~30 s | fresh-clone timed run (`git clone` → `pnpm install` → `pnpm dev:console`) | ✅ 2026-12-03, timed 41 s clone→ready, HTTP 200 on `/` and `/power` (see task report) |
| Production compose deploy boots (S3-compatible artifact storage via rustfs) | `docker compose up -d --build` | see task report — MinIO removed its Docker Hub images; compose switched to rustfs (M6 finding) |
| Customized pack shipped in 368 s from clean clone | `docs/pack-author-tutorial.md` (commit `1d81b70`) | ⚠️ accepted from the M5c recorded run |
| Every SLA/retry/budget/price lives in typed config; model ids priced in config | `pnpm check:config` | ✅ run in this session |
| Quickstart steps work on a clean clone | fresh-clone timed run | ✅ see task report |
| The Ground Truth Review (the scan on the website) is open source and stateless — every score derives from the published rubric, and the tool stores nothing: answers travel in signed tokens, email is the only delivery | `docs/scan-rubric.md` · `apps/scan` · `pnpm --filter @speedai-apps/scan dev` | ✅ 2026-12-04 — live at app.speedaitech.com/scan; the closed-source funnel app was retired the same day (see `docs/decisions/adr-funnel-open-source.md`) |

Notes:
- Numbers are re-derivable by anyone with the repo; publish with the commit
  hash pinned at posting time.
- Do not publish star/download counts from the fact pack until
  `docs/plans/proof-content-plan.md` C0 runs (it re-verifies external numbers
  with fetch dates).
