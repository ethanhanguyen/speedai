// POST /api/decision — owner decision through the approval gateway (channel: console).
import { NextResponse } from "next/server";
import { createLogger } from "@speedai/config";
import { DecisionBodySchema, type ApiError, type DecisionResponse } from "@speedai/console-kit";
import { consoleContext } from "../../../server/context.ts";
import { submitDecision } from "../../../server/projections.ts";

export async function POST(request: Request): Promise<Response> {
  const ctx = consoleContext();
  const log = createLogger(ctx.settings, { workspaceId: ctx.workspaceId });
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "request body must be JSON" } satisfies ApiError, { status: 400 });
  }
  const parsed = DecisionBodySchema.safeParse(raw);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ");
    log.warn({ issues: parsed.error.issues.length }, "invalid decision body rejected");
    return NextResponse.json({ error: `invalid decision body — ${details}` } satisfies ApiError, { status: 400 });
  }
  try {
    const result: DecisionResponse = await submitDecision(ctx, parsed.data);
    if (!result.applied) {
      log.warn({ reason: result.reason, approvalId: parsed.data.approvalId }, "decision was not applied");
      return NextResponse.json(result, { status: 409 });
    }
    return NextResponse.json(result);
  } catch (err) {
    log.error({ err }, "decision submission failed");
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) } satisfies ApiError, { status: 500 });
  }
}
