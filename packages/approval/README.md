# @speedai/approval

The human approval gateway, modeled as an operation (M2a).

- **Persistent queue** — every approval request is a row in `approval.requests`
  (DB, not memory) with a replay-stable id: a DBOS step replay after a crash
  resolves to the same row, so the run resumes on the decision instead of re-asking.
- **SLA escalation chains** — the configured chain (`settings.approval.escalationChain`)
  is walked tier by tier while the run waits; each breach emits `escalation.raised`
  and notifies the next tier. Chain exhausted → the step fails and the runtime's
  escalation path closes the run.
- **Decision records** — `approval.decisions` is append-only (INSERT/SELECT
  permission, no update path in code): approve/reject/modify with actor, timestamp,
  channel, and any edited args, plus the audited `approval.decision` event.
- **Delivery channels** — console (the queue itself), email (transport seam;
  production transport lands with connect in M4), HumanLayer (HTTP client over
  `settings.approval.humanlayer.*` + `SPEEDAI_HUMANLAYER_API_KEY`). Enabled per
  workspace via `settings.approval.enabledChannels`.
- **Protection hook** — `readDecision(approvalId)` is what packages/quality (M3)
  consumes for "approval obtained = check".

Every threshold lives in typed config (`settings.approval`); nothing is hardcoded.
