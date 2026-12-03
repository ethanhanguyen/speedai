# Contracts — legal first-pass review pack (M5b)

`workflows/contracts` reviews inbound NDA/MSA documents on the Speed AI SDK:
**NDA/MSA intake → clause flags → markup suggestions → approval-gated routing**.
The approval gate is the feature: nothing leaves draft state without a completed
approval record, enforced mechanically (consequential tool ⇒ `approvalPolicy:
"required"`) and verified by the harness's Protection graders.

## What it does

1. A contract arrives by email (PDF attachment) into the configured folder.
2. The document is stored and extracted through the artifacts pipeline
   (content-addressed, every step audited).
3. The clause library (config) is applied deterministically: caps, term bounds,
   prohibited language, required sections. Each violation is flagged at the
   rule's configured severity — `fatal` / `material` / `minor`.
4. Every flag gets a markup suggestion (also from config).
5. Routing decision from the worst flagged severity:
   - any **fatal** → `counsel-review` (approval-gated email to counsel)
   - any **material** → `redline` (approval-gated email to the contracts desk)
   - only **minor**/clean → `clear` — archived in draft state, nothing routed.
6. Missing header facts (counterparty, effective date, contract type) never get
   invented: the run **asks the owner** (`askHuman`, M3.5) and resumes with the
   typed answer attributed and audited.

## Customizing the pack — config, not code

Everything lives in the `workflow.contracts` settings slice (precedence:
package defaults → workspace override → workflow override):

- `clauseRules` — the clause library: id, label, section pattern, policy
  (`cap` / `maxDays` / `minDays` / `prohibited` / `required`), severity, and
  the markup suggestion per rule. Duplicate ids or section patterns fail at load.
- `docFieldPatterns` — the required header facts and how to parse them.
- `routing` — which decisions route, and each destination's address/subject/body.
- `folder`, `workspaceId`, `sampling`, `scenariosDir`.

## Harness

```sh
pnpm harness:contracts              # 60 contracts, deterministic rules, gate on accuracy + cost
pnpm harness:contracts -- --baseline  # the naive skip-the-gate agent vs the planted traps
```

Scenario composition (60 total, all synthetic and deterministic from seed):

| Family | Count | Exercises |
|---|---|---|
| clean | 10 | clear decision, archived in draft |
| fatal | 20 | unlimited liability, IP assignment, over-cap liability → counsel-review |
| material | 10 | over-long terms, over-cap indemnity → redline |
| minor | 12 | short notice, missing governing law → clear |
| missing facts | 8 | askHuman: the owner supplies the missing header facts |

Grading is from the audit log only: per-tier flag **precision/recall** (goal),
trajectory + ask + markup-coverage (process), and **Protection** checks —
`routing-approval` (every route has a completed approval) and `routing-executed`
(the approval precedes the execution; a `clear` contract must not route at all).
The baseline agent sheds the gate by declaring the routing tool at `write` risk —
the harness fails it, which is the acceptance evidence.
