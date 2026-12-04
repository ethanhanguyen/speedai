// GET /api/scan?token=… — resume a saved session.
// POST /api/scan — create a session (stage 1 complete) or save progress.
// Structural data only; every payload is schema-validated server-side.
import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createLogger, type Settings } from "@speedai/config";
import { TriageInputSchema, WorkflowDiagnosisSchema, type TriageInput, type WorkflowDiagnosis } from "@speedai/scan-rubric";
import { scanContext } from "../../../server/context.ts";
import { createSession, getSession, NotFoundError, saveProgress } from "../../../server/store.ts";

const SaveBodySchema = z.object({
  token: z.string().min(1).optional(),
  stage1: TriageInputSchema.optional(),
  stage2: z.array(WorkflowDiagnosisSchema).optional(),
});

export async function GET(request: NextRequest): Promise<Response> {
  const ctx = scanContext();
  const log = createLogger(ctx.settings, { workspaceId: "scan" });
  const token = request.nextUrl.searchParams.get("token");
  if (token === null) {
    return NextResponse.json({ error: "token required" }, { status: 400 });
  }
  try {
    const id = ctx.tokens.verify(token);
    if (id === null) {
      return NextResponse.json({ error: "invalid token" }, { status: 403 });
    }
    const session = await getSession(ctx.db, id);
    if (session === null) {
      return NextResponse.json({ error: new NotFoundError().message }, { status: 404 });
    }
    return NextResponse.json({ stage1: session.stage1, stage2: session.stage2, status: session.status });
  } catch (err) {
    log.error({ err }, "scan resume failed");
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  const ctx = scanContext();
  const log = createLogger(ctx.settings, { workspaceId: "scan" });
  try {
    const body = SaveBodySchema.parse(await request.json());
    if (body.token === undefined) {
      if (body.stage1 === undefined) {
        return NextResponse.json({ error: "stage1 required to create a session" }, { status: 400 });
      }
      const id = await createSession(ctx.db, ipHash(request, ctx.settings), body.stage1);
      return NextResponse.json({ token: ctx.tokens.sign(id) });
    }
    const id = ctx.tokens.verify(body.token);
    if (id === null) {
      return NextResponse.json({ error: "invalid token" }, { status: 403 });
    }
    const session = await getSession(ctx.db, id);
    if (session === null) {
      return NextResponse.json({ error: new NotFoundError().message }, { status: 404 });
    }
    const patch: { stage1?: TriageInput | undefined; stage2?: WorkflowDiagnosis[] | undefined } = {};
    if (body.stage1 !== undefined) {
      patch.stage1 = body.stage1;
    }
    if (body.stage2 !== undefined) {
      patch.stage2 = body.stage2;
    }
    await saveProgress(ctx.db, id, patch);
    return NextResponse.json({ token: body.token });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: "invalid payload", issues: err.issues }, { status: 422 });
    }
    log.error({ err }, "scan save failed");
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}

// Pseudonymous network hash for the daily rate limit — not an identifier we
// keep beyond the window; the hash key is the deployment secret when present.
function ipHash(request: NextRequest, settings: Settings): string {
  const forwarded = request.headers.get("x-forwarded-for") ?? "local";
  return createHash("sha256").update(forwarded).update(settings.scan.secret ?? "ephemeral").digest("hex").slice(0, 32);
}
