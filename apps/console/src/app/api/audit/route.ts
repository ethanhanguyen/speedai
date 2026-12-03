// GET /api/audit — keyset-paged raw log for the audit explorer.
import { NextResponse } from "next/server";
import { createLogger } from "@speedai/config";
import { EVENT_REGISTRY, type AuditEventType } from "@speedai/audit";
import type { ApiError, AuditPageResponse } from "@speedai/console-kit";
import { consoleContext } from "../../../server/context.ts";
import { auditPage } from "../../../server/projections.ts";

const AUDIT_EVENT_TYPES = Object.keys(EVENT_REGISTRY) as readonly AuditEventType[];

export async function GET(request: Request): Promise<Response> {
  const ctx = consoleContext();
  const log = createLogger(ctx.settings, { workspaceId: ctx.workspaceId });
  try {
    const url = new URL(request.url);
    const afterSeqParam = url.searchParams.get("afterSeq");
    const afterSeq = afterSeqParam === null ? undefined : Number(afterSeqParam);
    if (afterSeq !== undefined && (!Number.isInteger(afterSeq) || afterSeq < 0)) {
      return NextResponse.json({ error: `afterSeq must be a non-negative integer, got "${afterSeqParam ?? ""}"` } satisfies ApiError, { status: 400 });
    }
    const typesParam = url.searchParams.get("types");
    const unknown = typesParam === null ? [] : (typesParam.split(",").filter((type) => !(AUDIT_EVENT_TYPES as readonly string[]).includes(type)));
    if (unknown.length > 0) {
      return NextResponse.json({ error: `unknown event type(s): ${unknown.join(", ")}` } satisfies ApiError, { status: 400 });
    }
    const types = typesParam === null || typesParam.length === 0 ? undefined : (typesParam.split(",").filter((type) => (AUDIT_EVENT_TYPES as readonly string[]).includes(type)) as AuditEventType[]);
    const page: AuditPageResponse = await auditPage(ctx, { afterSeq, types });
    return NextResponse.json(page);
  } catch (err) {
    log.error({ err }, "audit explorer page failed");
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) } satisfies ApiError, { status: 500 });
  }
}
