# Demo video — script + shot list (60–90s)

Deliverable form: script + shot list (M6). Master recording is a separate
session; every shot below is produced by a command in the repo, so the edit
can be re-shot at any time without drift.

**Title:** "We approve it, then we kill it."
**Length:** ~75s. **Captions burned in** (most views are muted). Disclose the
synthetic inbox in the end-card footnote.

| # | Beat | Time | Shot | What is on screen | Audio / caption |
|---|------|------|------|-------------------|-----------------|
| 1 | Hook | 0:00–0:05 | Terminal, large font | `pnpm dev:inbox` processing the seeded inbox; queue card ticking | VO: "This agent just did a day of triage work. Now we're going to kill it mid-run — on purpose." |
| 2 | The pending approval | 0:05–0:15 | Console, simple mode | Approvals card: "3 emails awaiting your approval" — one flagged urgent | VO: "Before anything leaves, a human approves it. From their inbox." |
| 3 | Owner approves via email | 0:15–0:28 | Phone or second window | The approval email arrives; owner taps approve in a reply | VO: "No login. The owner replies to the email — the decision is attributed and audited." |
| 4 | The kill | 0:28–0:38 | Terminal split-screen | `kill -9 <worker pid>` — PID and timestamp visible | VO: "Now the kill. Mid-run. Process gone." |
| 5 | The restart | 0:38–0:52 | Terminal + console | Fresh worker process boots; run resumes from the last checkpoint; audit log shows the gap and the resume | VO: "A fresh process picks up exactly where the checkpoint left off. Nothing restarted, nothing lost." |
| 6 | Power-mode replay | 0:52–1:05 | Console, power mode | Trace viewer / replay player walking the same run step-by-step from the audit log | VO: "And the replay — the whole run, reconstructed from the audit log alone. The same log answers 'why did it send that email'." |
| 7 | Quality + cost card | 1:05–1:15 | Console, quality/spend cards | Real sampled accuracy and spend for the month; pricing comes from config | VO: "Quality and cost are operations here, not log lines — sampled, thresholded, alerted." |
| 8 | End card | 1:15–1:25 | Card | "Restart-safe. Audited. Approved by humans. The test is in the repo — run it." + repo URL + footnote: seeded synthetic inbox, mock model in CI; model prices ship in config | Music out |

## Shot-production notes

- Beats 1–7 are one recording session: terminal window + console browser
  profile + a phone (or second window) for the email approval.
- Every on-screen number must match the claim trace (`docs/launch/claims.md`)
  at the pinned commit; re-run `pnpm harness:dealflow` before recording.
- Export: 16:9 master for the site/docs + 1:1 and 9:16 cuts for social.
