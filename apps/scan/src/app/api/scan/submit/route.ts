// POST /api/scan/submit — the client answers are complete. Verify the token,
// validate the full input, build the deterministic document, and email: the
// OWNER gets the document + a deliver link (the review pass), the CLIENT gets a
// receipt only. Nothing is stored — the deliver link's signed token carries all
// the state, and its "reviewed" status exists only inside the owner's email.
import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createLogger } from "@speedai/config";
import { reviewFindings, ScanInputSchema } from "@speedai/scan-rubric";
import { FIT_BAND_SIZE, RUBRIC_VERSION } from "@speedai/scan-rubric";
import { captureServerEvent, flushAnalytics, type DocGeneratedProps } from "../../../../server/analytics.ts";
import { scanContext } from "../../../../server/context.ts";
import { sendClientConfirmation, sendReviewNotice } from "../../../../server/email.ts";

const SubmitBodySchema = z.object({
  token: z.string().min(1),
  email: z.string().email(),
  /** Consent to accumulate anonymized measured results (Phase E evidence engine). */
  consent: z.boolean(),
  /** Honeypot — hidden from humans; a filled field means a bot: fake success, nothing sent. */
  website: z.string().max(200).optional().default(""),
});

export async function POST(request: NextRequest): Promise<Response> {
  const ctx = scanContext();
  const log = createLogger(ctx.settings, { workspaceId: "scan" });
  try {
    const body = SubmitBodySchema.parse(await request.json());
    if (body.website.trim().length > 0) {
      // The stated honeypot contract: bots get a success-looking response and
      // nothing else happens — no document, no email, no event.
      return NextResponse.json({ status: "ignored" });
    }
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
    const findings = reviewFindings(input);

    // The reviewed-status token is minted NOW and exists only inside the owner's
    // review email — possession of that email is the whole authorization model.
    const reviewedToken = ctx.tokens.encode({ ...state, status: "reviewed", email: body.email, consent: body.consent, submittedAt: new Date().toISOString() });
    const submittedToken = ctx.tokens.encode({ ...state, status: "submitted", email: body.email, consent: body.consent, submittedAt: new Date().toISOString() });
    const notifyEmail = ctx.settings.scan.notifyEmail;
    if (notifyEmail === undefined) {
      return NextResponse.json({ error: "scan: notifyEmail is not configured — set it via the workspace overrides (scan.notifyEmail)" }, { status: 503 });
    }
    const origin = request.nextUrl.origin;
    const ownerEmailed = await sendReviewNotice(ctx.settings, { notifyEmail, origin }, document, findings, `${origin}/deliver?t=${encodeURIComponent(reviewedToken)}`);
    const clientEmailed = await sendClientConfirmation(ctx.settings, { notifyEmail, clientEmail: body.email, origin });

    // Structural events only. Without consent: counts. With consent: the
    // derived score vector — verdicts and band indices, never free text.
    const props: DocGeneratedProps = body.consent
      ? {
          workflows: input.workflows.length,
          rubricVersion: RUBRIC_VERSION,
          verdict: document.triage.verdict,
          fitBand: Math.floor(document.triage.fitScore / FIT_BAND_SIZE),
          findings: findings.length,
          workflowScores: document.defensibility.perWorkflow.map((wf) => ({
            verdict: wf.verdict,
            defTotal: wf.total,
            findings: findings.filter((f) => f.workflow === wf.workflow).length,
          })),
        }
      : { workflows: input.workflows.length };
    await captureServerEvent(ctx.settings, randomUUID(), "doc_generated", props);
    await flushAnalytics(ctx.settings);
    log.info(
      { verdict: document.triage.verdict, workflows: input.workflows.length, findings: findings.length, consented: body.consent },
      "scan: document generated — review pass queued",
    );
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
