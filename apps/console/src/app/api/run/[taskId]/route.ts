// GET /api/run/[taskId] — trace + replay for one run, one read.
import { NextResponse } from "next/server";
import { createLogger } from "@speedai/config";
import type { ApiError, RunDetailResponse } from "@speedai/console-kit";
import { consoleContext } from "../../../../server/context.ts";
import { runDetail, UnknownRunError } from "../../../../server/projections.ts";

export async function GET(_request: Request, { params }: { params: Promise<{ taskId: string }> }): Promise<Response> {
  const { taskId } = await params;
  const ctx = consoleContext();
  const log = createLogger(ctx.settings, { workspaceId: ctx.workspaceId, taskId });
  try {
    const model: RunDetailResponse = await runDetail(ctx, taskId);
    return NextResponse.json(model);
  } catch (err) {
    if (err instanceof UnknownRunError) {
      log.warn({}, "unknown run requested");
      return NextResponse.json({ error: err.message } satisfies ApiError, { status: 404 });
    }
    log.error({ err }, "run detail projection failed");
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) } satisfies ApiError, { status: 500 });
  }
}
