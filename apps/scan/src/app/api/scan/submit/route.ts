// POST /api/scan/submit — the client answers are complete. Verify the token,
// validate the full input, build the deterministic document, and email: the
// OWNER gets the document + a deliver link (the review pass), the CLIENT gets a
// receipt only. Nothing is stored — the deliver link's signed token carries all
// the state, and its "reviewed" status exists only inside the owner's email.
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createLogger } from "@speedai/config";
import { ScanInputSchema } from "@speedai/scan-rubric";
import { captureServerEvent, flushAnalytics } from "../../../../server/analytics.ts";
import { scanContext } from "../../../../server/context.ts";
import { sendClientConfirmation, sendReviewNotice } from "../../../../server/email.ts";

const SubmitBodySchema = z.object({
  token: z.string().min(1),
  email: z.string().email(),
  /** Consent to accumulate anonymized measured results (Phase E evidence engine). */
  consent: z.boolean(),
  /** Honeypot — real users never see it; bots that fill it get a fake success. */
  website: z.string().max(0).optional(),
});

export async function POST(request: NextRequest): Promise<Response> {
  const ctx = scanContext();
  const log = createLogger(ctx.settings, { workspaceId: "scan" });
  try {
    const body = SubmitBodySchema.parse(await request.json());
    const state = ctx.tokens.decode(body.token);
    if (state === null || state.stage1 === undefined || state.stage2 === undefined || state.stage2.length === 0) {
      return NextResponse.json({ error: "incomplete session — finish both stages first" }, { status: 400 });
    }
    if (state.status !== "draft") {
      return NextResponse.json({ error: "session already submitted — start a new scan" }, { status: 409 });
    }
    const input = ScanInputSchema.parse({ triage: state.stage1, workflows: state.stage2 });
    const { buildDecisionDocument } = await import("@speedai/scan-rubric");
    const document = buildDecisionDocument(input);

    // The reviewed-status token is minted NOW and exists only inside the owner's
    // review email — possession of that email is the whole authorization model.
    const reviewedToken = ctx.tokens.encode({ ...state, status: "reviewed", email: body.email, consent: body.consent, submittedAt: new Date().toISOString() });
    const submittedToken = ctx.tokens.encode({ ...state, status: "submitted", email: body.email, consent: body.consent, submittedAt: new Date().toISOString() });
    const notifyEmail = ctx.settings.scan.notifyEmail;
    if (notifyEmail === undefined) {
      return NextResponse.json({ error: "scan: notifyEmail is not configured — set it via the workspace overrides (scan.notifyEmail)" }, { status: 503 });
    }
    const origin = request.nextUrl.origin;
    const ownerEmailed = await sendReviewNotice(ctx.settings, { notifyEmail, origin }, document, `${origin}/deliver?t=${encodeURIComponent(reviewedToken)}`);
    const clientEmailed = await sendClientConfirmation(ctx.settings, { notifyEmail, clientEmail: body.email, origin });

    await captureServerEvent(ctx.settings, reviewedToken.slice(0, 16), "doc_generated", { workflows: input.workflows.length });
    await flushAnalytics();
    return NextResponse.json({
      status: "in-review",
      emailed: { owner: ownerEmailed, client: clientEmailed },
      // Dev/no-SMTP posture: the report URL is returned so the flow stays testable;
      // with SMTP configured this field is still returned but the client is told
      // the email copy is authoritative.
      reportUrl: `/report?t=${encodeURIComponent(submittedToken)}`,
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: "invalid payload", issues: err.issues }, { status: 422 });
    }
    log.error({ err }, "scan submit failed");
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
