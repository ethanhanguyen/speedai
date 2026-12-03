// GET /api/export?from=…&to=… — JSONL export of the workspace audit log.
import { createLogger } from "@speedai/config";
import { consoleContext } from "../../../server/context.ts";
import { exportJsonl } from "../../../server/projections.ts";

export async function GET(request: Request): Promise<Response> {
  const ctx = consoleContext();
  const log = createLogger(ctx.settings, { workspaceId: ctx.workspaceId });
  const url = new URL(request.url);
  const from = url.searchParams.get("from") ?? undefined;
  const to = url.searchParams.get("to") ?? undefined;
  try {
    const { text, count } = await exportJsonl(ctx, { from, to });
    return new Response(text, {
      status: 200,
      headers: {
        "content-type": "application/x-ndjson",
        "content-disposition": `attachment; filename="audit-export-${ctx.workspaceId}.jsonl"`,
        "x-event-count": String(count),
      },
    });
  } catch (err) {
    log.error({ err }, "audit export failed");
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
