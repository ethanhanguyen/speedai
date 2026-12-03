# README 3-Reader Test — M6

The polish pass in this milestone is informed by this test (the findings the M6
prompt refers to did not exist in the repo — recorded here for the first time,
from the README as of commit `1d81b70`).

## Reader 1 — skeptical HN builder

- Reads the capability table and asks "prove it". The README asserts outcomes
  ("97% handled correctly this month") with **no receipts and no link to the
  commands that reproduce them**. Fix: cite the harness/verification commands
  and link the claim trace.
- The 🚧 "watch the repo for launch updates" badge reads as vaporware — the
  quickstart, reference app, and harnesses already exist and run. Fix: replace
  the coming-soon framing with what runs *today*.
- No demo artifact is pointed at (no screenshot, no replay description). Accept
  for now: the launch post and site carry the demo; the README links to them.

## Reader 2 — agency owner (the buyer)

- Positioning ("built for agencies") is clear and lands. Gaps: nothing says
  what running it requires (Docker + Postgres, self-hosted) before the
  quickstart; a non-technical reader doesn't know the deployment shape. Fix:
  one line of requirements above the quickstart.
- The quickstart ends with "scaffold a new workflow" but never says what
  success looks like — what does the owner see when it works? Fix: state the
  expected outcome and link `docs/deploy.md`.

## Reader 3 — first-time contributor

- The two-line quickstart omits `pnpm install` and `cp .env.example .env` —
  the two steps `docs/deploy.md` correctly lists. Copy-paste of the README
  block fails or confuses. Fix: make the README block identical to the tested
  deploy steps.
- Docs table is good; no pointer to the authoring tutorial
  (`docs/pack-author-tutorial.md`) even though it is the fastest path to a
  first contribution-shaped win. Fix: add it.

## Verdict

All five fixes applied in this milestone's README pass; the quickstart block
was re-executed on a clean clone as part of M6 acceptance (timed run recorded
in the task report).
