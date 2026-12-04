// POST /api/scan/submit — finalize a session. Honeypot + daily rate limit guard
// the human review budget; the decision document is built deterministically from
// validated answers and stored for the human review pass. No review, no delivery.
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createLogger } from "@speedai/config";
import { ScanInputSchema } from "@speedai/scan-rubric";
import { captureServerEvent, flushAnalytics } from "../../../../server/analytics.ts";
import { scanContext } from "../../../../server/context.ts";
import { RateLimitedError, submitSession } from "../../../../server/store.ts";

const SubmitBodySchema = z.object({
  token: z.string().min(1),
  input: ScanInputSchema,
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
    const id = ctx.tokens.verify(body.token);
    if (id === null) {
      return NextResponse.json({ error: "invalid token" }, { status: 403 });
    }
    await submitSession(ctx.db, id, body.input, {
      email: body.email,
      consent: body.consent,
      rateLimitPerDay: ctx.settings.scan.rateLimitPerDay,
    });
    await captureServerEvent(ctx.settings, id, "doc_generated", { workflows: body.input.workflows.length });
    await flushAnalytics();
    return NextResponse.json({ reportUrl: `/report/${id}?t=${encodeURIComponent(body.token)}`, status: "in-review" });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: "invalid payload", issues: err.issues }, { status: 422 });
    }
    if (err instanceof RateLimitedError) {
      return NextResponse.json({ error: err.message }, { status: 429 });
    }
    log.error({ err }, "scan submit failed");
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
