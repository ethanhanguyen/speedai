// defineWorkflow unit tests: definition validation fails fast with actionable
// errors; the runner chains steps through ctx.step (checkpointed), enforces the
// declared tool surface, validates final outputs, and rejects undeclared triggers.
import { describe, expect, it } from "vitest";
import { z, type ZodType } from "zod";
import type { TaskContext, TaskPayloadView } from "./executor.ts";
import type { ToolSpec } from "./tools.ts";
import { ask, defineWorkflow, emailInbound, fanOut, manualTrigger, route, scheduleTrigger, sequence, type WorkflowDefinition } from "./workflow.ts";

// Deterministic fake context: steps run inline; calls are recorded for assertions.
function fakeContext(options?: { stepDelayError?: Error; askAnswers?: Record<string, unknown> }): { ctx: TaskContext; steps: string[]; toolCalls: string[]; agentToolSets: string[][]; asks: { name: string; question: string; answer: unknown }[] } {
  const steps: string[] = [];
  const toolCalls: string[] = [];
  const agentToolSets: string[][] = [];
  const asks: { name: string; question: string; answer: unknown }[] = [];
  const ctx: TaskContext = {
    workspaceId: "ws-test",
    taskId: "task-1",
    runId: "run_task-1",
    step: async (name, fn) => {
      steps.push(name);
      if (options?.stepDelayError) {
        throw options.stepDelayError;
      }
      return fn();
    },
    stepAll: async <T, R>(name: string, items: readonly T[], fn: (item: T, index: number) => Promise<R>) => {
      const results: R[] = [];
      for (const [index, item] of items.entries()) {
        steps.push(`${name}[${String(index)}]`);
        results.push(await fn(item, index));
      }
      return results;
    },
    ask: async <T>({ name, question, schema }: { name: string; question: string; schema: ZodType<T> }) => {
      steps.push(`ask:${name}`);
      const answer = options?.askAnswers?.[name];
      const parsed = schema.safeParse(answer);
      if (!parsed.success) {
        throw new Error(`ask "${name}": no answer prepared or the prepared answer failed schema validation — ${parsed.error.message}`);
      }
      asks.push({ name, question, answer: parsed.data });
      return parsed.data;
    },
    callTool: async (spec, _args) => {
      toolCalls.push(spec.tool);
      return { ok: true } as never;
    },
    agent: (agentOptions) => {
      agentToolSets.push((agentOptions.tools ?? []).map((spec) => spec.tool));
      return { run: async () => ({ text: "ok" }) };
    },
  };
  return { ctx, steps, toolCalls, agentToolSets, asks };
}

function task(overrides?: Partial<TaskPayloadView>): TaskPayloadView {
  return {
    workspaceId: "ws-test",
    taskId: "task-1",
    runId: "run_task-1",
    trigger: "emailInbound",
    title: "Test task",
    payload: {},
    ...overrides,
  };
}

const noopTool: ToolSpec<{ value: string }, { ok: boolean }> = {
  tool: "noop",
  riskLevel: "read",
  description: "does nothing",
  inputSchema: z.object({ value: z.string() }),
  execute: async () => ({ ok: true }),
};

interface BaseState {
  a: number;
  b: string;
}

const baseDefinition: WorkflowDefinition<BaseState, undefined> = {
  name: "test-workflow",
  triggers: [emailInbound({ folder: "INBOX" }), manualTrigger()],
  steps: [
    { name: "one", run: async () => ({ a: 1 }) },
    { name: "two", run: async () => ({ b: "x" }) },
  ],
  outputs: { a: z.number(), b: z.string() },
  quality: {
    graders: [{ name: "accuracy", tier: "goal" as const }],
    sampling: { rate: 0.5, min: 2, window: "24h" },
    scenarios: "./scenarios",
  },
};

describe("defineWorkflow — definition validation (fail fast)", () => {
  it("rejects an empty trigger list", () => {
    expect(() => defineWorkflow({ ...baseDefinition, triggers: [] })).toThrow(/at least one trigger/);
  });

  it("rejects an unknown trigger kind", () => {
    expect(() => defineWorkflow({ ...baseDefinition, triggers: [{ kind: "carrierPigeon" as never, options: {} }] })).toThrow(/unknown trigger kind/);
  });

  it("rejects zero steps and duplicate step names", () => {
    expect(() => defineWorkflow({ ...baseDefinition, steps: [] })).toThrow(/at least one step/);
    expect(() =>
      defineWorkflow({
        ...baseDefinition,
        steps: [...baseDefinition.steps, { name: "one", run: async () => ({}) }],
      }),
    ).toThrow(/duplicate node name "one"/);
  });

  it("rejects the reserved outputs step name", () => {
    expect(() =>
      defineWorkflow({
        ...baseDefinition,
        steps: [...baseDefinition.steps, { name: "outputs", run: async () => ({}) }],
      }),
    ).toThrow(/reserved/);
  });

  it("rejects an invalid quality block and an invalid config slice with actionable paths", () => {
    expect(() =>
      defineWorkflow({
        ...baseDefinition,
        quality: { ...baseDefinition.quality, sampling: { rate: 2, min: 0, window: "24h" } },
      }),
    ).toThrow(/invalid quality config — sampling\.rate/);
    expect(() =>
      defineWorkflow({
        ...baseDefinition,
        config: { schema: z.object({ threshold: z.number().min(1) }), value: { threshold: 0 } },
      }),
    ).toThrow(/invalid config — threshold/);
  });

  it("validates trigger options at construction", () => {
    expect(() => emailInbound({ folder: "" })).toThrow(/folder must be non-empty|folder must be a non-empty string/);
    expect(scheduleTrigger()).toMatchObject({ kind: "schedule" });
    expect(manualTrigger()).toMatchObject({ kind: "manual" });
  });

  it("enforces the approval policy (M2a): consequential tools must be gated, read/write tools must not", () => {
    const consequential: ToolSpec & { approvalPolicy?: "auto" | "required" } = {
      tool: "send-reply",
      riskLevel: "consequential",
      description: "sends a reply",
      inputSchema: z.object({ message: z.string() }),
      execute: async () => ({ sent: true }),
    };
    // Missing policy on a consequential tool is a definition error, not a silent bypass.
    expect(() => defineWorkflow({ ...baseDefinition, tools: [consequential] })).toThrow(/approvalPolicy "required"/);
    // "auto" on a consequential tool is equally rejected.
    expect(() => defineWorkflow({ ...baseDefinition, tools: [{ ...consequential, approvalPolicy: "auto" }] })).toThrow(/approvalPolicy "required"/);
    // A gated read tool is theater — rejected too.
    expect(() =>
      defineWorkflow({
        ...baseDefinition,
        tools: [{ ...noopTool, approvalPolicy: "required" }],
      }),
    ).toThrow(/only consequential tools are approval-gated/);
    // The valid declaration passes and is carried on the workflow.
    const workflow = defineWorkflow({ ...baseDefinition, tools: [{ ...consequential, approvalPolicy: "required" }] });
    expect(workflow.tools[0]?.approvalPolicy).toBe("required");
  });
});

describe("defineWorkflow — runner semantics", () => {
  it("runs every step through ctx.step in declaration order and validates outputs", async () => {
    const workflow = defineWorkflow<{ a: number; b: string }, undefined>(baseDefinition);
    const { ctx, steps } = fakeContext();

    await workflow.runner(task(), ctx);

    expect(steps).toEqual(["one", "two", "outputs"]);
  });

  it("carries the validated config into step args", async () => {
    let seen: unknown;
    const workflow = defineWorkflow<{ note: string }, { greeting: string }>({
      ...baseDefinition,
      steps: [{ name: "one", run: async ({ config }) => { seen = config; return { note: config.greeting }; } }],
      outputs: { note: z.string() },
      config: { schema: z.object({ greeting: z.string() }), value: { greeting: "hello" } },
    });
    const { ctx, steps } = fakeContext();
    await workflow.runner(task(), ctx);
    expect(seen).toEqual({ greeting: "hello" });
    expect(steps).toEqual(["one", "outputs"]);
    expect(workflow.config).toEqual({ greeting: "hello" });
  });

  it("rejects tasks whose trigger the workflow does not declare", async () => {
    const workflow = defineWorkflow<{ a: number; b: string }, undefined>(baseDefinition);
    const { ctx } = fakeContext();
    await expect(workflow.runner(task({ trigger: "schedule" }), ctx)).rejects.toThrow(/declares only \[emailInbound, manual\]/);
  });

  it("blocks tool calls outside the declared surface, from both callTool and agent", async () => {
    const workflow = defineWorkflow<{ a: number }, undefined>({
      ...baseDefinition,
      outputs: { a: z.number() },
      tools: [noopTool],
      steps: [
        {
          name: "one",
          run: async ({ ctx: stepCtx }) => {
            await expect(stepCtx.callTool({ ...noopTool, tool: "undeclared" }, { value: "x" })).rejects.toThrow(/not declared in workflow.tools/);
            const agent = stepCtx.agent({});
            await agent.run("go");
            return { a: 1 };
          },
        },
      ],
    });
    const { ctx, agentToolSets } = fakeContext();
    await workflow.runner(task(), ctx);
    // Agent defaulted to the declared tool set without the step passing tools.
    expect(agentToolSets).toEqual([["noop"]]);
  });

  it("fails the run loudly when final state does not satisfy the output schemas", async () => {
    const workflow = defineWorkflow<{ a: number; b: string }, undefined>({
      ...baseDefinition,
      steps: [{ name: "one", run: async () => ({ a: 1 }) }], // b never set
    });
    const { ctx, steps } = fakeContext();
    await expect(workflow.runner(task(), ctx)).rejects.toThrow(/outputs failed schema validation — b:/);
    expect(steps).toEqual(["one", "outputs"]);
  });

  it("exposes the validated quality block on the workflow", () => {
    const workflow = defineWorkflow<{ a: number; b: string }, undefined>(baseDefinition);
    expect(workflow.quality).toEqual(baseDefinition.quality);
    expect(workflow.triggers.map((t) => t.kind)).toEqual(["emailInbound", "manual"]);
  });
});

// ------------------------------------------------------- M3.5 graph validation --

describe("defineWorkflow v2 — graph validation fails fast with paths", () => {
  const outputs = { label: z.string(), items: z.array(z.string()), answer: z.string(), more: z.array(z.string()) };

  function graphDefinition(steps: WorkflowDefinition<{ label: string; items: string[]; answer: string; more: string[] }, undefined>["steps"]): WorkflowDefinition<{ label: string; items: string[]; answer: string; more: string[] }, undefined> {
    return {
      name: "graph-workflow",
      triggers: [manualTrigger()],
      steps,
      outputs,
      quality: baseDefinition.quality,
    };
  }

  it("rejects a route targeting an unknown step, naming the path", () => {
    expect(() =>
      defineWorkflow(
        graphDefinition([
          { name: "one", run: async () => ({}) },
          route({ name: "decide", targets: { go: "nope" }, decide: async () => "go" }),
          { name: "two", run: async () => ({}) },
        ]),
      ),
    ).toThrow(/route "decide" targets unknown step "nope" \(branch "go"\)/);
  });

  it("rejects a backward route target — graphs are forward-only", () => {
    expect(() =>
      defineWorkflow(
        graphDefinition([
          { name: "one", run: async () => ({}) },
          route({ name: "decide", targets: { back: "one" }, decide: async () => "back" }),
        ]),
      ),
    ).toThrow(/route "decide" targets "one" at or before itself — graphs are forward-only/);
  });

  it("rejects a route with no targets", () => {
    expect(() =>
      defineWorkflow(
        graphDefinition([
          route({ name: "decide", targets: {}, decide: async () => "x" as never }),
          { name: "one", run: async () => ({}) },
        ]),
      ),
    ).toThrow(/route "decide" declares no targets/);
  });

  it("rejects unreachable nodes", () => {
    expect(() =>
      defineWorkflow(
        graphDefinition([
          { name: "one", run: async () => ({}) },
          route({ name: "decide", targets: { done: null }, decide: async () => "done" }),
          { name: "never-run", run: async () => ({}) },
        ]),
      ),
    ).toThrow(/node "never-run" is unreachable/);
  });

  it("rejects fan-out and ask nodes writing overlapping state keys", () => {
    expect(() =>
      defineWorkflow(
        graphDefinition([
          { name: "one", run: async () => ({ items: ["a"] }) },
          fanOut({ name: "process", over: "items", into: "items", item: async ({ item }) => String(item) }),
        ]),
      ),
    ).toThrow(/fan-out "process" reads and writes the same state key "items"/);
    expect(() =>
      defineWorkflow(
        graphDefinition([
          { name: "one", run: async () => ({ items: ["a"], more: [] }) },
          fanOut({ name: "first", over: "items", into: "more", item: async ({ item }) => String(item) }),
          fanOut({ name: "second", over: "items", into: "more", item: async ({ item }) => String(item) }),
          { name: "done", run: async () => ({}) },
        ]),
      ),
    ).toThrow(/fan-out "second" writes state key "more" already written by fan-out "first"/);
  });

  it("rejects fan-out over or into state keys that are not declared array outputs", () => {
    expect(() =>
      defineWorkflow(
        graphDefinition([
          { name: "one", run: async () => ({}) },
          fanOut({ name: "process", over: "label", into: "items", item: async ({ item }) => String(item) }),
        ]),
      ),
    ).toThrow(/reads state key "label" whose schema is not an array/);
    expect(() =>
      defineWorkflow(
        graphDefinition([
          { name: "one", run: async () => ({}) },
          fanOut({ name: "process", over: "items", into: "label", item: async ({ item }) => String(item) as never }),
        ]),
      ),
    ).toThrow(/writes state key "label" whose schema is not an array/);
    expect(() =>
      defineWorkflow(
        graphDefinition([
          { name: "one", run: async () => ({}) },
          fanOut({ name: "process", over: "missing" as never, into: "items", item: async ({ item }) => String(item) }),
        ]),
      ),
    ).toThrow(/reads state key "missing" which is not declared in outputs/);
  });

  it("rejects ask nodes writing undeclared state keys", () => {
    expect(() =>
      defineWorkflow(
        graphDefinition([
          ask({ name: "ask-owner", into: "not-declared" as never, question: async () => "q", schema: z.string() as never }),
          { name: "one", run: async () => ({}) },
        ]),
      ),
    ).toThrow(/ask "ask-owner" writes state key "not-declared" which is not declared in outputs/);
  });

  it("inlines named sequences for reuse and rejects empty, recursive, and duplicate sequences", async () => {
    const reused = sequence<{ label: string; items: string[]; answer: string; more: string[] }, undefined>("shared", [
      { name: "in-seq", run: async () => ({ label: "set-by-sequence", items: [], answer: "", more: [] }) },
    ]);
    const workflow = defineWorkflow(graphDefinition([reused, { name: "mid", run: async () => ({}) }]));
    const { ctx, steps } = fakeContext();
    await workflow.runner(task({ trigger: "manual" }), ctx);
    expect(steps).toEqual(["in-seq", "mid", "outputs"]);

    // Reuse means define-once-splice-where-needed; a SECOND splice of the same
    // sequence would duplicate checkpoint names, so it fails loudly instead.
    expect(() => defineWorkflow(graphDefinition([reused, { name: "mid", run: async () => ({}) }, reused]))).toThrow(
      /sequence "shared" is inserted again at "shared" — checkpoint names must be unique per graph/,
    );
    expect(() => defineWorkflow(graphDefinition([sequence("empty", [])]))).toThrow(/sequence "empty" is empty/);
    expect(() =>
      defineWorkflow(
        graphDefinition([
          sequence("outer", [sequence("outer", [{ name: "one", run: async () => ({}) }])]),
        ]),
      ),
    ).toThrow(/two different sequences share the name "outer"/);
    expect(() =>
      defineWorkflow(
        graphDefinition([
          sequence("s", [{ name: "one", run: async () => ({}) }]),
          { name: "one", run: async () => ({}) },
        ]),
      ),
    ).toThrow(/duplicate node name "one" \(at "s.one" and "one"\)/);
  });
});

// ---------------------------------------------------------- M3.5 walk semantics --

describe("defineWorkflow v2 — the graph walk", () => {
  interface WalkState {
    label: string;
    items: string[];
    analyses: string[];
    answer: string;
  }

  function walkDefinition(overrides?: { decide?: (state: WalkState) => Promise<"skip" | "process">; items?: string[] }) {
    return defineWorkflow<WalkState, undefined>({
      name: "walk-workflow",
      triggers: [manualTrigger()],
      tools: [],
      outputs: { label: z.string(), items: z.array(z.string()), analyses: z.array(z.string()), answer: z.string() },
      quality: baseDefinition.quality,
      steps: [
        // classify pre-seeds the fan-out/ask keys so a route that skips both still
        // produces a valid final state (skipped structural nodes contribute defaults).
        { name: "classify", run: async () => ({ label: "urgent", items: overrides?.items ?? ["a", "b", "c"], analyses: [], answer: "" }) },
        route({
          name: "route-branch",
          targets: { skip: null, process: "analyze" },
          decide: ({ state }) => overrides?.decide?.(state) ?? Promise.resolve(state.label === "urgent" ? ("skip" as const) : ("process" as const)),
        }),
        fanOut({
          name: "analyze",
          over: "items",
          into: "analyses",
          item: async ({ item, index }) => `${String(index)}:${String(item)}`,
        }),
        ask({ name: "ask-owner", into: "answer", question: async ({ state }) => `about ${state.label}?`, schema: z.string().min(1) }),
        { name: "finish", run: async () => ({}) },
      ],
    });
  }

  it("the urgent branch skips the fan-out and ask entirely (records the branch in the route checkpoint)", async () => {
    const workflow = walkDefinition();
    const { ctx, steps } = fakeContext();
    await workflow.runner(task({ trigger: "manual" }), ctx);
    expect(steps).toEqual(["classify", "route-branch", "outputs"]);
  });

  it("the process branch runs the fan-out with instance-qualified names and the ask", async () => {
    const workflow = walkDefinition({ decide: async () => "process" });
    const { ctx, steps, asks } = fakeContext({ askAnswers: { "ask-owner": "the answer" } });
    await workflow.runner(task({ trigger: "manual" }), ctx);
    expect(steps).toEqual(["classify", "route-branch", "analyze[0]", "analyze[1]", "analyze[2]", "ask:ask-owner", "finish", "outputs"]);
    expect(asks).toEqual([{ name: "ask-owner", question: "about urgent?", answer: "the answer" }]);
  });

  it("an invalid ask answer fails the run loudly (never silently proceeds)", async () => {
    const workflow = walkDefinition({ decide: async () => "process" });
    const { ctx } = fakeContext({ askAnswers: { "ask-owner": "" } });
    await expect(workflow.runner(task({ trigger: "manual" }), ctx)).rejects.toThrow(/ask "ask-owner":.*schema validation/s);
  });

  it("an empty collection fan-out merges an empty result without executing items", async () => {
    const workflow = walkDefinition({ decide: async () => "process", items: [] });
    const { ctx, steps } = fakeContext({ askAnswers: { "ask-owner": "x" } });
    await workflow.runner(task({ trigger: "manual" }), ctx);
    expect(steps).toEqual(["classify", "route-branch", "ask:ask-owner", "finish", "outputs"]);
  });

  it("a route returning an undeclared branch fails loudly inside the checkpoint", async () => {
    const workflow = walkDefinition({ decide: async () => "nope" as never });
    const { ctx } = fakeContext();
    await expect(workflow.runner(task({ trigger: "manual" }), ctx)).rejects.toThrow(/route "route-branch" returned branch "nope"/);
  });
});
