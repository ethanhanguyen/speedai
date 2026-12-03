// GET /api/simple — all simple-mode cards from one projection pass.
import { NextResponse } from "next/server";
import { createLogger } from "@speedai/config";
import type { ApiError, SimpleResponse } from "@speedai/console-kit";
import { consoleContext } from "../../../server/context.ts";
import { simpleViews } from "../../../server/projections.ts";

export async function GET(): Promise<Response> {
  const ctx = consoleContext();
  const log = createLogger(ctx.settings, { workspaceId: ctx.workspaceId });
  try {
    const views: SimpleResponse = await simpleViews(ctx);
    return NextResponse.json(views);
  } catch (err) {
    log.error({ err }, "simple-mode projection failed");
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) } satisfies ApiError, { status: 500 });
  }
}
