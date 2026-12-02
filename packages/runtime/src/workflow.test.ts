// defineWorkflow unit tests: definition validation fails fast with actionable
// errors; the runner chains steps through ctx.step (checkpointed), enforces the
// declared tool surface, validates final outputs, and rejects undeclared triggers.
import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { TaskContext, TaskPayloadView } from "./executor.ts";
import type { ToolSpec } from "./tools.ts";
import { defineWorkflow, emailInbound, manualTrigger, scheduleTrigger, type WorkflowDefinition } from "./workflow.ts";

// Deterministic fake context: steps run inline; calls are recorded for assertions.
function fakeContext(options?: { stepDelayError?: Error }): { ctx: TaskContext; steps: string[]; toolCalls: string[]; agentToolSets: string[][] } {
  const steps: string[] = [];
  const toolCalls: string[] = [];
  const agentToolSets: string[][] = [];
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
    callTool: async (spec, _args) => {
      toolCalls.push(spec.tool);
      return { ok: true } as never;
    },
    agent: (agentOptions) => {
      agentToolSets.push((agentOptions.tools ?? []).map((spec) => spec.tool));
      return { run: async () => ({ text: "ok" }) };
    },
  };
  return { ctx, steps, toolCalls, agentToolSets };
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
    ).toThrow(/duplicate step name "one"/);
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
