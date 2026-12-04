// POST /api/scan/deliver — the owner's "deliver" click (possession of the
// review email is the authorization: the reviewed-status token exists nowhere
// else). Sends the client their document link. Nothing is stored anywhere.
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createLogger } from "@speedai/config";
import { captureServerEvent, flushAnalytics } from "../../../../server/analytics.ts";
import { scanContext } from "../../../../server/context.ts";
import { sendDelivery } from "../../../../server/email.ts";

const DeliverBodySchema = z.object({ token: z.string().min(1) });

export async function POST(request: NextRequest): Promise<Response> {
  const ctx = scanContext();
  const log = createLogger(ctx.settings, { workspaceId: "scan" });
  try {
    const { token } = DeliverBodySchema.parse(await request.json());
    const state = ctx.tokens.decode(token);
    if (state === null) {
      return NextResponse.json({ error: "invalid token" }, { status: 403 });
    }
    if (state.status !== "reviewed" || state.email === undefined) {
      return NextResponse.json({ error: "this link is not a reviewed deliverable" }, { status: 409 });
    }
    const notifyEmail = ctx.settings.scan.notifyEmail;
    if (notifyEmail === undefined) {
      return NextResponse.json({ error: "scan: notifyEmail is not configured" }, { status: 503 });
    }
    const sent = await sendDelivery(ctx.settings, { notifyEmail, clientEmail: state.email, origin: request.nextUrl.origin }, `${request.nextUrl.origin}/report?t=${encodeURIComponent(token)}`);
    await captureServerEvent(ctx.settings, token.slice(0, 16), "doc_shared", { delivered: sent });
    await flushAnalytics();
    return NextResponse.json({ ok: true, delivered: sent, to: state.email });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: "invalid payload" }, { status: 422 });
    }
    log.error({ err }, "scan delivery failed");
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
