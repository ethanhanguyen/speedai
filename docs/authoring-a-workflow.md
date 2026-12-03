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

## The step graph (M3.5): routes, fan-out, and asks

Real processes branch, fan out, and wait on people. The step list accepts four node
kinds (see `apps/inbox`'s triage — this is its real graph):

```ts
import { ask, fanOut, route } from "@speedai/runtime";

steps: [
  { name: "load-email", run: ... },
  { name: "classify",   run: ... },            // sets classification (+ missingInfo)
  route({
    name: "route-urgency",
    targets: { "urgent-skip-draft": null, "continue": "route-missing-info" },
    decide: ({ state }) => Promise.resolve(state.classification.label === "urgent" ? "urgent-skip-draft" : "continue"),
  }),
  route({
    name: "route-missing-info",
    targets: { ask: "ask-owner", direct: "reply" },
    decide: ({ state }) => Promise.resolve(state.missingInfo !== undefined ? "ask" : "direct"),
  }),
  ask({
    name: "ask-owner",
    into: "ownerAnswer",
    question: ({ state }) => Promise.resolve(state.missingInfo?.question ?? "..."),
    schema: z.string().min(1),
  }),
  { name: "reply", run: ... },                 // uses state.ownerAnswer when present
]
```

- **Route nodes** branch. The decision runs INSIDE the route's checkpoint and its
  outcome (`{ branch, target }`) is the checkpoint's recorded result — the audit log
  reconstructs which branch was taken and why; a resumed run replays the decision, it
  never re-decides outside a checkpoint. `targets` maps branch keys to step names;
  `null` leaves the graph (the `outputs` checkpoint runs).
- **Fall-through is the rule.** A non-route node always continues to the next node, so
  mutually exclusive branches must exit with a terminator route (`targets: { done: null }`)
  instead of running into the other branch's steps.
- **Fan-out nodes** run one checkpointed step per collection item with
  instance-qualified names (`analyze[0]`, `analyze[1]`, …). Items' results land
  index-aligned in the `into` array — they cannot overlap. Parallelism is capped by
  `settings.runtime.fanOut.maxConcurrency` (workspace-overridable). A killed run
  resumes with completed items replayed from their checkpoints; only unfinished items
  re-execute.
- **Ask nodes** park the run for a typed human answer through the SAME approval
  queue, SLA chain, delivery channels, and decision audit as any approval — one queue,
  one delivery path. The question must be deterministic from checkpointed state (it
  seeds the approval id, so the ask survives restarts); the answer is validated
  against `schema` inside the waiting checkpoint and stored on the state key `into`.
- **Named sub-sequences** (`sequence("name", [...nodes])`) structure a graph for
  authoring reuse; a sequence is inlined at load (its name prefixes validation paths).
  A sequence is spliced in once per graph — a second splice would duplicate checkpoint
  names, so it fails loudly instead.

Everything is validated at definition time, with paths: unknown route targets,
backward targets (graphs are forward-only — weeks-long iteration is the case entity's
job, landing in M4), unreachable nodes, duplicate names, fan-out/ask nodes writing
overlapping state keys, and `over`/`into` keys that are not declared array outputs all
fail at load.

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
