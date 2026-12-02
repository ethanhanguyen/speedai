# @speedai/config

Typed settings loader for the whole SDK (invariant 3 — no magic numbers, no hardcoded values).

- Precedence: package defaults → env (**secrets/DSNs only**) → workspace override → workflow override
- Validation at load with actionable errors (offending path + layer named)
- `SECRET_ENV` is the only sanctioned `process.env` surface in the repo (lint-enforced)
- `createLogger` — the only sanctioned logger; binds `workspaceId`/`taskId`/`runId` on every
  line and redacts secret-typed settings
