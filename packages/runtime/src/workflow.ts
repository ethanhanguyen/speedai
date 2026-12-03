// defineWorkflow (M1c): the workflow seam from docs/architecture.md. Workflows
// declare logic — triggers, typed checkpointed steps, tools (with risk levels and
// approval policy), output schemas, and the quality block — and the platform
// provides everything else: queueing, checkpointing, audit, approval routing.
//
// What this file enforces mechanically (not aspirationally):
// - steps run through ctx.step(), so every step boundary is a durable checkpoint
//   emitting step.checkpoint (started/completed + result) to the audit log;
// - steps may only call tools declared on the workflow — undeclared tool use fails
//   the run loudly instead of silently widening the workflow's action surface;
// - the final state is validated against the declared output schemas in a final
//   "outputs" checkpoint, so a run's outputs are always in the audit log;
// - the quality block (graders/sampling/scenarios) is validated and carried on the
//   definition now; packages/quality consumes it in M3;
// - the workflow config slice is validated against the workflow's own zod schema
//   at definition time — startup fails fast with an actionable error (invariant 3).
import { z } from "zod";
import type { TaskContext, TaskPayloadView, TaskRunner } from "./executor.ts";
import { TASK_TRIGGERS, type TaskTrigger } from "./intake.ts";
import type { ToolSpec } from "./tools.ts";

// ----------------------------------------------------------------- triggers --

/** A declared trigger: intake kind plus its validated options (e.g. folder). */
export interface WorkflowTrigger {
  kind: TaskTrigger;
  options: Readonly<Record<string, string | number | boolean>>;
}

/** Inbound email in the given folder (production adapter arrives with connect, M4). */
export function emailInbound(options: { folder: string }): WorkflowTrigger {
  if (options.folder.length === 0) {
    throw new Error("emailInbound trigger: folder must be a non-empty string");
  }
  return { kind: "emailInbound", options: { folder: options.folder } };
}

/** Operator-initiated run (e.g. re-triage one email, run the digest now). */
export function manualTrigger(): WorkflowTrigger {
  return { kind: "manual", options: {} };
}

/**
 * Scheduled run. The schedule itself lives in config (invariant 3: no cron
 * expressions inline) — the deploying app owns the timer and submits the task;
 * this trigger only declares that the workflow accepts scheduled runs.
 */
export function scheduleTrigger(): WorkflowTrigger {
  return { kind: "schedule", options: {} };
}

// ------------------------------------------------------------------ quality --

export type GraderTier = "goal" | "process" | "protection";

/**
 * The workflow's quality harness spec (M3 consumes; M1c accepts, validates and
 * stores it so the definition is already the contract quality will read).
 */
export const QualityConfigSchema = z.object({
  graders: z.array(
    z.object({
      name: z.string().min(1),
      tier: z.enum(["goal", "process", "protection"]),
    }),
  ),
  sampling: z.object({
    /** Fraction of live runs sampled (0..1) — comes from config, never inline. */
    rate: z.number().min(0).max(1),
    /** Minimum runs sampled per window regardless of rate. */
    min: z.number().int().min(0),
    window: z.string().min(1),
  }),
  /** Path to the workflow's seeded scenario cases (dev + CI harness). */
  scenarios: z.string().min(1),
});
export type WorkflowQuality = z.infer<typeof QualityConfigSchema>;

// -------------------------------------------------------------------- steps --

export interface StepArgs<TState extends object, TConfig> {
  ctx: TaskContext;
  task: TaskPayloadView;
  /** State accumulated by the steps before this one (checkpointed by DBOS). */
  state: Readonly<TState>;
  /** The workflow's validated config slice (invariant 3). */
  config: TConfig;
}

export interface WorkflowStep<TState extends object, TConfig = unknown> {
  /** Discriminator: absent = a plain step (the v1 shape, still valid in v2 graphs). */
  kind?: undefined;
  name: string;
  run(args: StepArgs<TState, TConfig>): Promise<Partial<TState>>;
}

// ------------------------------------------------------------- graph nodes (v2) --
//
// The step list is a graph (M3.5): plain steps in declaration order, route steps
// that branch, fan-out nodes that run a checkpointed step per collection item in
// parallel, and ask nodes that park the run for a typed human answer. There is no
// new engine: every node executes through ctx.step / ctx.stepAll / ctx.ask, so
// step.checkpoint events (and DBOS checkpoints) are unchanged.

/**
 * A route step: the branch decision is made INSIDE this checkpointed step and the
 * outcome (branch key + target) is its recorded result — replay reconstructs the
 * taken branch from step.checkpoint results, never by re-deciding outside a
 * checkpoint. Targets are declared statically so unknown branch targets,
 * backward jumps (loops are out of scope for v0 — weeks-long iteration is the M4
 * case entity's job), and unreachable steps all fail at load.
 */
export interface RouteNode<TState extends object, TConfig = unknown> {
  kind: "route";
  name: string;
  /** branch key → target step name; `null` = leave the graph (the outputs checkpoint). */
  targets: Readonly<Record<string, string | null>>;
  /** Returns a branch KEY (a key of `targets`), validated inside the checkpoint. */
  decide(args: StepArgs<TState, TConfig>): Promise<string>;
}

export interface FanOutNode<TState extends object, TConfig = unknown> {
  kind: "fanOut";
  name: string;
  /** State key holding the collection to fan over — must be an array in the outputs schemas. */
  over: keyof TState & string;
  /** State key (array) receiving item results, index-aligned with `over` — items cannot overlap. */
  into: keyof TState & string;
  item(args: StepArgs<TState, TConfig> & { item: unknown; index: number }): Promise<unknown>;
}

export interface AskNode<TState extends object, TConfig = unknown> {
  kind: "ask";
  name: string;
  /** State key receiving the typed answer. */
  into: keyof TState & string;
  /** Built from checkpointed state — must be deterministic (it seeds the approval id). */
  question(args: StepArgs<TState, TConfig>): Promise<string>;
  schema: z.ZodType<unknown>;
}

export interface SequenceNode<TState extends object, TConfig = unknown> {
  kind: "sequence";
  /** Named for reuse and for validation paths; a sequence is inlined, not a checkpoint. */
  name: string;
  nodes: readonly GraphNode<TState, TConfig>[];
}

export type GraphNode<TState extends object, TConfig> =
  | WorkflowStep<TState, TConfig>
  | RouteNode<TState, TConfig>
  | FanOutNode<TState, TConfig>
  | AskNode<TState, TConfig>
  | SequenceNode<TState, TConfig>;

/** The builders return loose nodes (the load-time validation re-checks everything); the generics give authors precise item/answer types. */
export function route<TState extends object, TConfig, TTargets extends Readonly<Record<string, string | null>>>(
  definition: { name: string; targets: TTargets; decide(args: StepArgs<TState, TConfig>): Promise<keyof TTargets & string> },
): RouteNode<TState, TConfig> {
  return { kind: "route", name: definition.name, targets: definition.targets, decide: definition.decide as RouteNode<TState, TConfig>["decide"] };
}

export function fanOut<TState extends object, TConfig, TOver extends keyof TState & string, TInto extends keyof TState & string>(
  definition: {
    name: string;
    over: TOver;
    into: TInto;
    item(args: StepArgs<TState, TConfig> & { item: TState[TOver] extends readonly (infer U)[] ? U : never; index: number }): Promise<TState[TInto] extends readonly (infer U)[] ? U : never>;
  },
): FanOutNode<TState, TConfig> {
  return { kind: "fanOut", name: definition.name, over: definition.over, into: definition.into, item: definition.item as FanOutNode<TState, TConfig>["item"] };
}

export function ask<TState extends object, TConfig, TInto extends keyof TState & string>(
  definition: { name: string; into: TInto; question(args: StepArgs<TState, TConfig>): Promise<string>; schema: z.ZodType<TState[TInto]> },
): AskNode<TState, TConfig> {
  return { kind: "ask", name: definition.name, into: definition.into, question: definition.question, schema: definition.schema as z.ZodType<unknown> };
}

export function sequence<TState extends object, TConfig>(name: string, nodes: readonly GraphNode<TState, TConfig>[]): SequenceNode<TState, TConfig> {
  return { kind: "sequence", name, nodes };
}

// ---------------------------------------------------------------- definition --

export interface WorkflowDefinition<TState extends object, TConfig> {
  name: string;
  triggers: readonly WorkflowTrigger[];
  /**
   * The step graph (M3.5): plain steps in declaration order, plus route nodes
   * (branch), fan-out nodes (parallel per-item checkpointed steps), ask nodes
   * (park for a typed human answer), and named sequences (inlined for reuse).
   * Everything is validated at load with paths — see validateGraph.
   */
  steps: readonly GraphNode<TState, TConfig>[];
  /**
   * The workflow's complete action surface. Every tool declares a risk level and
   * an approval policy — enforced mechanically at definition time: consequential
   * tools must be "required" (gated by the approval gateway), read/write tools
   * must not be. Consequential calls run under idempotency keys.
   */
  tools?: readonly (ToolSpec & { approvalPolicy?: "auto" | "required" })[];
  /** Final run outputs — the merged step state must satisfy every schema. */
  outputs: { [K in keyof TState]: z.ZodType<TState[K]> };
  quality: WorkflowQuality;
  /** The workflow's config: zod schema + the loaded settings slice to validate. */
  config?: { schema: z.ZodType<TConfig>; value: unknown };
}

export interface Workflow<TConfig> {
  readonly name: string;
  readonly triggers: readonly WorkflowTrigger[];
  readonly quality: WorkflowQuality;
  readonly tools: readonly (ToolSpec & { approvalPolicy?: "auto" | "required" })[];
  readonly config: TConfig;
  /** Dispatchable TaskRunner — compose into createRuntime's runner. */
  runner: TaskRunner;
}

const RESERVED_STEP_NAME = "outputs";

function firstIssue(error: z.ZodError): string {
  return error.issues
    .map((issue) => (issue.path.length > 0 ? `${issue.path.join(".")}: ` : "") + issue.message)
    .join("; ");
}

// ------------------------------------------------------------ graph validation --

function nodeKindLabel<TState extends object, TConfig>(node: GraphNode<TState, TConfig>): string {
  return node.kind === undefined ? "step" : node.kind;
}

/**
 * Inline named sequences (cycle-guarded) and validate the graph at load —
 * mirroring the tool-surface enforcement: unknown branch targets, unreachable
 * steps, duplicate names, and overlapping fan-out/ask state keys all fail here,
 * each error naming its path (sequence names joined with dots).
 *
 * Graphs are forward-only in v0 (a route may not target an earlier node): loops
 * are the M4 case entity's territory (scheduled follow-up triggers), not graph
 * back-edges — this keeps the walk finite without a step budget knob.
 */
function inlineAndValidateGraph<TState extends object, TConfig>(
  workflowName: string,
  graph: readonly GraphNode<TState, TConfig>[],
  outputs: { [K in keyof TState]: z.ZodType<TState[K]> },
): readonly GraphNode<TState, TConfig>[] {
  if (graph.length === 0) {
    throw new Error(`workflow "${workflowName}": at least one step is required`);
  }
  const outputKeys = new Set<string>(Object.keys(outputs));
  const outputSchemas = outputs as unknown as Record<string, z.ZodType>;

  const inlined: { node: GraphNode<TState, TConfig>; path: string }[] = [];
  /** Sequences currently being inlined (cycle guard, by object identity). */
  const inlining = new Set<object>();
  /** First object seen per sequence name — reuse of the SAME sequence is legal; two different sequences sharing a name is not. */
  const sequenceNameOwners = new Map<string, object>();

  const inlineNode = (node: GraphNode<TState, TConfig>, path: string): void => {
    const here = path.length > 0 ? `${path}.${node.name}` : node.name;
    if (node.kind === "sequence") {
      if (inlining.has(node)) {
        throw new Error(`workflow "${workflowName}": sequence "${here}" contains itself — recursive sequences are not supported`);
      }
      const owner = sequenceNameOwners.get(node.name);
      if (owner !== undefined && owner !== node) {
        throw new Error(`workflow "${workflowName}": duplicate sequence name "${here}" — two different sequences share the name "${node.name}"`);
      }
      if (owner === node && inlined.some((entry) => entry.path.startsWith(`${here}.`))) {
        throw new Error(`workflow "${workflowName}": sequence "${here}" is inserted again at "${here}" — checkpoint names must be unique per graph (reuse the sequence builder across workflows, or name the second insertion differently)`);
      }
      if (node.nodes.length === 0) {
        throw new Error(`workflow "${workflowName}": sequence "${here}" is empty`);
      }
      sequenceNameOwners.set(node.name, node);
      inlining.add(node);
      for (const inner of node.nodes) {
        inlineNode(inner, here);
      }
      inlining.delete(node);
      return;
    }
    inlined.push({ node, path: here });
  };
  for (const node of graph) {
    inlineNode(node, "");
  }

  const indexByName = new Map<string, number>();
  for (const [index, { node, path }] of inlined.entries()) {
    if (node.name.length === 0) {
      throw new Error(`workflow "${workflowName}": ${nodeKindLabel(node)} at "${path}" has an empty name — node names must be non-empty`);
    }
    if (node.name === RESERVED_STEP_NAME) {
      throw new Error(`workflow "${workflowName}": node name "${RESERVED_STEP_NAME}" is reserved for the outputs checkpoint (at "${path}")`);
    }
    const existing = indexByName.get(node.name);
    if (existing !== undefined) {
      const existingPath = inlined[existing]?.path ?? "?";
      throw new Error(`workflow "${workflowName}": duplicate node name "${node.name}" (at "${existingPath}" and "${path}") — node names must be unique (they are checkpoint ids)`);
    }
    indexByName.set(node.name, index);
  }

  // Route nodes: every target must name a LATER node (or null = leave the graph).
  for (const [index, { node, path }] of inlined.entries()) {
    if (node.kind !== "route") {
      continue;
    }
    const entries = Object.entries(node.targets);
    if (entries.length === 0) {
      throw new Error(`workflow "${workflowName}": route "${path}" declares no targets — a route must branch somewhere`);
    }
    for (const [branch, target] of entries) {
      if (target === null) {
        continue;
      }
      const targetIndex = indexByName.get(target);
      if (targetIndex === undefined) {
        throw new Error(`workflow "${workflowName}": route "${path}" targets unknown step "${target}" (branch "${branch}")`);
      }
      if (targetIndex <= index) {
        throw new Error(`workflow "${workflowName}": route "${path}" targets "${target}" at or before itself — graphs are forward-only (loops are the M4 case entity's job)`);
      }
    }
  }

  // Fan-out and ask nodes write single state keys — overlapping writes fail at load.
  const intoOwners = new Map<string, string>();
  const claimInto = (key: string, path: string, writer: string): void => {
    if (!outputKeys.has(key)) {
      throw new Error(`workflow "${workflowName}": ${writer} "${path}" writes state key "${key}" which is not declared in outputs`);
    }
    const owner = intoOwners.get(key);
    if (owner !== undefined) {
      throw new Error(`workflow "${workflowName}": ${writer} "${path}" writes state key "${key}" already written by ${owner} — fan-out and ask writes must not overlap`);
    }
    intoOwners.set(key, `${writer} "${path}"`);
  };
  for (const { node, path } of inlined) {
    if (node.kind === "fanOut") {
      if (node.over === node.into) {
        throw new Error(`workflow "${workflowName}": fan-out "${path}" reads and writes the same state key "${node.over}"`);
      }
      if (!outputKeys.has(node.over)) {
        throw new Error(`workflow "${workflowName}": fan-out "${path}" reads state key "${node.over}" which is not declared in outputs`);
      }
      if (!(outputSchemas[node.over] instanceof z.ZodArray)) {
        throw new Error(`workflow "${workflowName}": fan-out "${path}" reads state key "${node.over}" whose schema is not an array`);
      }
      claimInto(node.into, path, "fan-out");
      if (!(outputSchemas[node.into] instanceof z.ZodArray)) {
        throw new Error(`workflow "${workflowName}": fan-out "${path}" writes state key "${node.into}" whose schema is not an array`);
      }
    }
    if (node.kind === "ask") {
      claimInto(node.into, path, "ask");
    }
  }

  // Reachability: fall-through edges for every non-route node; route nodes edge
  // only to their declared targets. Anything not reachable from node 0 fails.
  const reachable = new Set<number>([0]);
  const queue: number[] = [0];
  while (queue.length > 0) {
    const index = queue.shift();
    if (index === undefined) {
      continue;
    }
    const entry = inlined[index];
    if (entry === undefined) {
      continue;
    }
    const { node } = entry;
    if (node.kind === "route") {
      for (const target of Object.values(node.targets)) {
        if (target === null) {
          continue;
        }
        const targetIndex = indexByName.get(target);
        if (targetIndex === undefined) {
          // Route targets were validated above; this is defense, not silence.
          throw new Error(`workflow "${workflowName}": route "${entry.path}" targets unknown step "${target}"`);
        }
        if (!reachable.has(targetIndex)) {
          reachable.add(targetIndex);
          queue.push(targetIndex);
        }
      }
      continue;
    }
    const next = index + 1;
    if (next < inlined.length && !reachable.has(next)) {
      reachable.add(next);
      queue.push(next);
    }
  }
  for (const [index, { path }] of inlined.entries()) {
    if (!reachable.has(index)) {
      throw new Error(`workflow "${workflowName}": node "${path}" is unreachable — no route targets it and it never follows a reachable node`);
    }
  }

  return inlined.map(({ node }) => node);
}

export function defineWorkflow<TState extends object, TConfig = undefined>(
  definition: WorkflowDefinition<TState, TConfig>,
): Workflow<TConfig> {
  const name = definition.name;
  if (definition.triggers.length === 0) {
    throw new Error(`workflow "${name}": at least one trigger is required`);
  }
  for (const trigger of definition.triggers) {
    if (!TASK_TRIGGERS.includes(trigger.kind)) {
      throw new Error(`workflow "${name}": unknown trigger kind "${String(trigger.kind)}" — expected one of ${TASK_TRIGGERS.join(", ")}`);
    }
  }
  const graph = inlineAndValidateGraph(name, definition.steps, definition.outputs);
  const nodeIndex = new Map<string, number>(graph.map((node, index) => [node.name, index]));

  const parsedQuality = QualityConfigSchema.safeParse(definition.quality);
  if (!parsedQuality.success) {
    throw new Error(`workflow "${name}": invalid quality config — ${firstIssue(parsedQuality.error)}`);
  }

  let config: TConfig;
  if (definition.config !== undefined) {
    const parsedConfig = definition.config.schema.safeParse(definition.config.value);
    if (!parsedConfig.success) {
      throw new Error(`workflow "${name}": invalid config — ${firstIssue(parsedConfig.error)}`);
    }
    config = parsedConfig.data;
  } else {
    config = undefined as TConfig;
  }

  const declaredTriggers = new Set(definition.triggers.map((trigger) => trigger.kind));
  const declaredTools = definition.tools ?? [];
  const declaredToolNames = new Set(declaredTools.map((tool) => tool.tool));
  const outputSchemas = Object.entries(definition.outputs) as [keyof TState & string, z.ZodType][];

  // Approval policy is enforced mechanically (M2a): a consequential tool MUST be
  // gated ("required") — the human gateway is not optional for actions that touch
  // the world; read/write tools MUST NOT be gated (their gate would be theater).
  for (const tool of declaredTools) {
    if (tool.riskLevel === "consequential" && tool.approvalPolicy !== "required") {
      throw new Error(
        `workflow "${name}": consequential tool "${tool.tool}" must declare approvalPolicy "required" — consequential actions never run without human sign-off`,
      );
    }
    if (tool.riskLevel !== "consequential" && tool.approvalPolicy === "required") {
      throw new Error(
        `workflow "${name}": tool "${tool.tool}" has riskLevel "${tool.riskLevel}" with approvalPolicy "required" — only consequential tools are approval-gated; lower the risk level or drop the policy`,
      );
    }
  }

  const assertDeclaredTool = (toolName: string): void => {
    if (!declaredToolNames.has(toolName)) {
      throw new Error(
        `workflow "${name}": tool "${toolName}" is not declared in workflow.tools — declare it with a risk level and approval policy before calling it`,
      );
    }
  };

  // Scope the task context to this workflow: tool calls outside the declared
  // surface throw; agent tool defaults come from the declaration.
  const scopedContext = (ctx: TaskContext): TaskContext => {
    return {
      ...ctx,
      callTool: async (spec, args) => {
        assertDeclaredTool(spec.tool);
        return ctx.callTool(spec, args);
      },
      agent: (options) => {
        const tools = options.tools ?? declaredTools;
        for (const spec of tools) {
          assertDeclaredTool(spec.tool);
        }
        return ctx.agent({
          // exactOptionalPropertyTypes: only set instructions when actually provided.
          ...(options.instructions !== undefined ? { instructions: options.instructions } : {}),
          tools,
        });
      },
    };
  };

  const runner: TaskRunner = async (task, ctx) => {
    if (!declaredTriggers.has(task.trigger)) {
      throw new Error(
        `workflow "${name}" received a "${task.trigger}" task but declares only [${[...declaredTriggers].join(", ")}] — route the task to a workflow that declares this trigger`,
      );
    }
    const scoped = scopedContext(ctx);

    // The graph walk is deterministic: every decision input is checkpointed state
    // (step results), so a recovered run re-derives the same path and replays
    // completed checkpoints without re-running their bodies — no cursor is stored
    // outside DBOS's checkpoints.
    let state = {} as TState;
    let cursor = 0;
    while (cursor < graph.length) {
      const node = graph[cursor];
      if (node === undefined) {
        throw new Error(`workflow "${name}": graph walk stepped past the node list at ${String(cursor)} — internal invariant violated`);
      }
      if (node.kind === "route") {
        // The branch decision happens INSIDE this checkpointed step; the recorded
        // outcome (branch + target) is what replay reconstructs (invariant 1).
        const outcome = await scoped.step(node.name, async () => {
          const branch = await node.decide({ ctx: scoped, task, state, config });
          const target = node.targets[branch];
          if (target === undefined) {
            throw new Error(`workflow "${name}": route "${node.name}" returned branch "${branch}" which it does not declare in targets`);
          }
          return { branch, target };
        });
        if (outcome.target === null) {
          break;
        }
        const targetIndex = nodeIndex.get(outcome.target);
        if (targetIndex === undefined) {
          throw new Error(`workflow "${name}": route "${node.name}" targets unknown step "${outcome.target}" — internal invariant violated (targets were validated at load)`);
        }
        cursor = targetIndex;
        continue;
      }
      if (node.kind === "fanOut") {
        const items = state[node.over];
        if (!Array.isArray(items)) {
          throw new Error(`workflow "${name}": fan-out "${node.name}" expected an array in state["${node.over}"] — got ${items === null ? "null" : typeof items}`);
        }
        // Results are index-aligned with the collection: items cannot overlap.
        const results = await scoped.stepAll(node.name, items, (item, index) =>
          node.item({ ctx: scoped, task, state, config, item, index }),
        );
        state = { ...state, [node.into]: results };
        cursor += 1;
        continue;
      }
      if (node.kind === "ask") {
        // The question is built from checkpointed state — deterministic, so the
        // derived approval id is replay-stable (the ask survives restarts).
        const question = await node.question({ ctx: scoped, task, state, config });
        const answer = await scoped.ask({ name: node.name, question, schema: node.schema });
        state = { ...state, [node.into]: answer };
        cursor += 1;
        continue;
      }
      if (node.kind === "sequence") {
        // Inlining removed sequences at load; this is unreachable defense.
        throw new Error(`workflow "${name}": sequence "${node.name}" survived inlining — internal invariant violated`);
      }
      // Plain step: the merged state is produced inside the checkpoint so DBOS
      // records it — a recovered run resumes with the step's merged output.
      state = await scoped.step(node.name, async () => {
        const partial = await node.run({ ctx: scoped, task, state, config });
        return { ...state, ...partial };
      });
      cursor += 1;
    }

    await scoped.step(RESERVED_STEP_NAME, async () => {
      const issues: string[] = [];
      for (const [key, schema] of outputSchemas) {
        const parsed = schema.safeParse(state[key]);
        if (!parsed.success) {
          issues.push(`${key}: ${firstIssue(parsed.error)}`);
        }
      }
      if (issues.length > 0) {
        throw new Error(`workflow "${name}": final outputs failed schema validation — ${issues.join("; ")}`);
      }
      return state;
    });
  };

  return {
    name,
    triggers: definition.triggers,
    quality: parsedQuality.data,
    tools: declaredTools,
    config,
    runner,
  };
}
