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
  name: string;
  run(args: StepArgs<TState, TConfig>): Promise<Partial<TState>>;
}

// ---------------------------------------------------------------- definition --

export interface WorkflowDefinition<TState extends object, TConfig> {
  name: string;
  triggers: readonly WorkflowTrigger[];
  steps: readonly WorkflowStep<TState, TConfig>[];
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
  if (definition.steps.length === 0) {
    throw new Error(`workflow "${name}": at least one step is required`);
  }
  const stepNames = new Set<string>();
  for (const step of definition.steps) {
    if (step.name.length === 0) {
      throw new Error(`workflow "${name}": step names must be non-empty`);
    }
    if (step.name === RESERVED_STEP_NAME) {
      throw new Error(`workflow "${name}": step name "${RESERVED_STEP_NAME}" is reserved for the outputs checkpoint`);
    }
    if (stepNames.has(step.name)) {
      throw new Error(`workflow "${name}": duplicate step name "${step.name}" — step names must be unique (they are checkpoint ids)`);
    }
    stepNames.add(step.name);
  }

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

    let state = {} as TState;
    for (const step of definition.steps) {
      // The merged state is produced inside the checkpoint so DBOS records it:
      // a recovered run resumes with the step's merged output, not a re-merge.
      state = await scoped.step(step.name, async () => {
        const partial = await step.run({ ctx: scoped, task, state, config });
        return { ...state, ...partial };
      });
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
