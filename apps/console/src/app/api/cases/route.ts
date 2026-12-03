// GET /api/cases — power-mode case view (M4).
import { NextResponse } from "next/server";
import { createLogger } from "@speedai/config";
import type { ApiError, CaseViewResponse } from "@speedai/console-kit";
import { consoleContext } from "../../../server/context.ts";
import { caseView } from "../../../server/projections.ts";

export async function GET(): Promise<Response> {
  const ctx = consoleContext();
  const log = createLogger(ctx.settings, { workspaceId: ctx.workspaceId });
  try {
    const model: CaseViewResponse = await caseView(ctx);
    return NextResponse.json(model);
  } catch (err) {
    log.error({ err }, "case view projection failed");
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) } satisfies ApiError, { status: 500 });
  }
}
