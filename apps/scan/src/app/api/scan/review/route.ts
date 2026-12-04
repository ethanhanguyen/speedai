// The human review pass — the only surface that turns a stored document into a
// delivered one. Protected by the single deployment secret header (x-scan-secret):
// no user auth system, one shared key the owner holds. Secret unset → 503, stated.
import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createLogger } from "@speedai/config";
import { captureServerEvent, flushAnalytics } from "../../../../server/analytics.ts";
import { scanContext } from "../../../../server/context.ts";
import { sendDeliveryNotice } from "../../../../server/email.ts";
import { getSession, reviewQueue } from "../../../../server/store.ts";

const DeliverBodySchema = z.object({ id: z.string().uuid() });

const REVIEW_QUEUE_LIMIT = 20;

export async function GET(request: NextRequest): Promise<Response> {
  const ctx = scanContext();
  const gate = authorized(request, ctx.settings);
  if (gate !== true) {
    return gate;
  }
  const rows = await reviewQueue(ctx.db, REVIEW_QUEUE_LIMIT);
  return NextResponse.json({
    queue: rows.map((row) => ({
      id: row.id,
      updatedAt: row.updatedAt,
      email: row.email,
      consent: row.consent,
      workflow: (row.stage2 as { name?: string }[])[0]?.name ?? "(unnamed)",
    })),
  });
}

export async function POST(request: NextRequest): Promise<Response> {
  const ctx = scanContext();
  const log = createLogger(ctx.settings, { workspaceId: "scan" });
  const gate = authorized(request, ctx.settings);
  if (gate !== true) {
    return gate;
  }
  try {
    const { id } = DeliverBodySchema.parse(await request.json());
    const session = await getSession(ctx.db, id);
    if (session === null || session.document === null || session.status !== "submitted") {
      return NextResponse.json({ error: "no submitted document for that id" }, { status: 404 });
    }
    if (session.email === "") {
      return NextResponse.json({ error: "session carries no delivery address" }, { status: 409 });
    }
    const sent = await sendDeliveryNotice(ctx.settings, session.email, {
      reportUrl: `${request.nextUrl.origin}/report/${session.id}`,
      workflowName: (session.stage2 as { name?: string }[])[0]?.name ?? "your workflow",
    });
    await captureServerEvent(ctx.settings, session.id, "doc_shared", { delivered: sent });
    await flushAnalytics();
    return NextResponse.json({ ok: true, sent });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: "invalid payload" }, { status: 422 });
    }
    log.error({ err }, "scan delivery failed");
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}

/** Timing-safe secret check. 503 (not 401) when no secret is configured — stated posture. */
function authorized(request: NextRequest, settings: ReturnType<typeof scanContext>["settings"]): Response | true {
  if (settings.scan.secret === undefined) {
    return NextResponse.json({ error: "review endpoints need SPEEDAI_SCAN_SECRET set in the environment" }, { status: 503 });
  }
  const given = Buffer.from(request.headers.get("x-scan-secret") ?? "");
  const expected = Buffer.from(settings.scan.secret);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  return true;
}
