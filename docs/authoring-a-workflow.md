# Authoring a workflow

*Started from the real reference example (`apps/inbox`) in M1c — this page grows as the
SDK grows. Everything here is backed by working code, not aspiration.*

A workflow declares **what** happens; the platform provides **how** it happens: queueing,
checkpointing, audit, approval routing, cost accounting, and (later) console rendering.

## The minimal shape

```ts
import { defineWorkflow, emailInbound, manualTrigger } from "@speedai/runtime";

const workflow = defineWorkflow<StateType, ConfigType>({
  name: "inbox-triage",
  triggers: [emailInbound({ folder: "INBOX" }), manualTrigger()],
  tools: [],                                   // every tool this workflow may call
  steps: [
    { name: "load-email", run: async ({ task, state, config, ctx }) => ({ email: ... }) },
    { name: "classify",   run: async ({ ctx, state, config }) => ({ classification: ... }) },
  ],
  outputs: { email: EmailRefSchema, classification: ClassificationSchema },
  quality: {
    graders: [{ name: "triage-accuracy", tier: "goal" }],
    sampling: config.sampling,                 // rates come from config, never inline
    scenarios: config.scenariosDir,
  },
  config: { schema: InboxConfigSchema, value: settings.workflow["inbox"] },
});
```

## What the platform does for you

- **Durable steps.** Every step runs through `ctx.step(...)`: its boundary is a DBOS
  checkpoint and a `step.checkpoint` audit event (started/completed, with the step's
  result). A crash resumes from the last checkpoint — never a restart.
- **State.** Each step returns a `Partial<StateType>`; the merged state is recorded
  inside the checkpoint, so a resumed run continues with the recorded merge.
- **A closed tool surface.** Steps can only call tools declared in `tools`. An undeclared
  tool call throws and fails the run loudly. Declared tools carry a `riskLevel` and an
  `approvalPolicy` — enforced at definition time: a `consequential` tool must be
  `"required"` (the approval gateway parks the run until a human decides; the run
  resumes after a crash on the same decision), and read/write tools must not be gated.
  Consequential tools run under idempotency keys.
- **Validated outputs.** After the last step, a reserved `outputs` checkpoint validates
  the final state against your output schemas. The validated outputs are in the audit
  log — run histories and console views reconstruct them from there.
- **A typed config slice.** Your `config.schema` validates the workflow's slice of
  `settings.workflow["<name>"]` at startup (precedence: package defaults → env secrets →
  workspace override → workflow override). Bad config fails fast at load, with paths.
- **A quality contract.** The `quality` block (graders, sampling spec, scenario path) is
  validated and stored on the definition now; `packages/quality` consumes it in M3.

## Rules that keep a workflow honest

1. **Deterministic rules first.** Like `apps/inbox`'s triage: cheap deterministic rules
   classify; the LLM only sees what rules could not decide — behind a config flag.
2. **No thresholds inline.** Keywords, rates, schedules, timeouts — all in the workflow's
   config schema with defaults.
3. **Fail loudly.** Throw on missing payload fields, missing data, unparseable model
   output (then use the configured fallback and log a warning). Silent degradation is a
   bug, not a fallback strategy.
4. **JSON-serializable state.** Step state is checkpoint data — keep it plain data.

## Dispatch: more than one workflow per app

An app routes tasks to workflows by the workflow name its intake declared in the task
payload (`{ workflow: "inbox-triage" }`). See `createInboxRunner` in `apps/inbox` — an
unknown or missing name fails the task loudly.

## Running the reference example

```sh
pnpm dev:inbox     # seeded inbox → triage runs → run-history JSON → digest event
```

Zero API cost by construction: with `llmClassification` off (the default), no model is
called at all; with it on, CI uses the mock model and dev wires a real provider.
