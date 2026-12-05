// POST /api/scan/deliver — the owner's "deliver" click (possession of the
// review email is the authorization: the reviewed-status token exists nowhere
// else). The owner must acknowledge exactly the findings the document raises —
// the server recomputes them, so a blind click cannot skip the review content.
// Sends the client their document link. Nothing is stored anywhere.
import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createLogger } from "@speedai/config";
import { reviewFindings, ScanInputSchema } from "@speedai/scan-rubric";
import { captureServerEvent, flushAnalytics, type DocSharedProps } from "../../../../server/analytics.ts";
import { scanContext } from "../../../../server/context.ts";
import { sendDelivery } from "../../../../server/email.ts";

const DeliverBodySchema = z.object({
  token: z.string().min(1),
  /** The finding ids the owner checked on the review console — must match the server's set. */
  acknowledgedFindingIds: z.array(z.string()).default([]),
});

/** Order-insensitive set equality: dedupe + sort both sides, then compare. */
function sameSet(a: readonly string[], b: readonly string[]): boolean {
  const normalize = (values: readonly string[]): string[] => [...new Set(values)].sort();
  const left = normalize(a);
  const right = normalize(b);
  return left.length === right.length && left.every((value, i) => value === right[i]);
}

export async function POST(request: NextRequest): Promise<Response> {
  const ctx = scanContext();
  const log = createLogger(ctx.settings, { workspaceId: "scan" });
  try {
    const body = DeliverBodySchema.parse(await request.json());
    const state = ctx.tokens.decode(body.token);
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
    // Recompute the findings from the token's own answers — the acknowledgment
    // must name exactly what this document raises, no more, no less.
    const parsed = ScanInputSchema.safeParse({ triage: state.stage1, workflows: state.stage2 });
    if (!parsed.success) {
      return NextResponse.json({ error: "this link carries an incomplete scan" }, { status: 409 });
    }
    const expected = reviewFindings(parsed.data).map((f) => f.id);
    if (!sameSet(expected, body.acknowledgedFindingIds)) {
      return NextResponse.json(
        { error: "acknowledged findings do not match this document — re-read the review console and confirm the listed checks" },
        { status: 409 },
      );
    }
    const sent = await sendDelivery(ctx.settings, { notifyEmail, clientEmail: state.email, origin: request.nextUrl.origin }, `${request.nextUrl.origin}/report?t=${encodeURIComponent(body.token)}`);
    const props: DocSharedProps = { delivered: sent, acknowledgedFindings: expected.length };
    await captureServerEvent(ctx.settings, randomUUID(), "doc_shared", props);
    await flushAnalytics(ctx.settings);
    log.info({ acknowledgedFindings: expected.length, delivered: sent }, "scan: owner delivered after review pass");
    return NextResponse.json({ ok: true, delivered: sent, to: state.email });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: "invalid payload" }, { status: 422 });
    }
    log.error({ err }, "scan delivery failed");
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
