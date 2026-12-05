// The stateless session API.
//   GET /api/scan?token=…  → decode and return the saved state.
//   POST /api/scan         → create (stage1) or merge (token + stage patches),
//                            returning a freshly-signed token. Nothing is stored.
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createLogger } from "@speedai/config";
import { TriageInputSchema, WorkflowDiagnosisSchema } from "@speedai/scan-rubric";
import { scanContext } from "../../../server/context.ts";
import type { ScanState } from "../../../server/token.ts";

const CreateBodySchema = z.object({
  token: z.string().min(1).optional(),
  stage1: TriageInputSchema.optional(),
  stage2: z.array(WorkflowDiagnosisSchema).optional(),
  /** Correction: mint a fresh draft prefilled from an existing session's answers. */
  from: z.string().min(1).optional(),
});

export async function GET(request: NextRequest): Promise<Response> {
  const ctx = scanContext();
  const log = createLogger(ctx.settings, { workspaceId: "scan" });
  const token = request.nextUrl.searchParams.get("token");
  if (token === null) {
    return NextResponse.json({ error: "token required" }, { status: 400 });
  }
  try {
    const state = ctx.tokens.decode(token);
    if (state === null) {
      return NextResponse.json({ error: "invalid token" }, { status: 403 });
    }
    return NextResponse.json({ state });
  } catch (err) {
    log.error({ err }, "scan resume failed");
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  const ctx = scanContext();
  const log = createLogger(ctx.settings, { workspaceId: "scan" });
  try {
    const body = CreateBodySchema.parse(await request.json());
    if (body.from !== undefined) {
      // Correction path: the prior session's answers prefilled into a NEW draft
      // token. The old session is untouched — stateless means no revocation, so
      // supersession is a stated owner procedure, not a server action.
      const prior = ctx.tokens.decode(body.from);
      if (prior === null || prior.stage1 === undefined) {
        return NextResponse.json({ error: "invalid source token" }, { status: 403 });
      }
      const token = ctx.tokens.encode({ v: 1, stage1: prior.stage1, stage2: prior.stage2 ?? [], status: "draft" });
      return NextResponse.json({ token, correction: true });
    }
    if (body.token === undefined && body.stage1 === undefined) {
      return NextResponse.json({ error: "stage1 required to create a session" }, { status: 400 });
    }
    let state: ScanState;
    if (body.token === undefined) {
      state = { v: 1, stage1: body.stage1, stage2: [], status: "draft" };
    } else {
      const prior = ctx.tokens.decode(body.token);
      if (prior === null) {
        return NextResponse.json({ error: "invalid token" }, { status: 403 });
      }
      // Never let a save silently downgrade a submitted/reviewed session.
      if (prior.status !== "draft") {
        return NextResponse.json({ error: "session already submitted — start a new scan" }, { status: 409 });
      }
      state = {
        ...prior,
        stage1: body.stage1 ?? prior.stage1,
        stage2: body.stage2 ?? prior.stage2,
      };
    }
    const token = ctx.tokens.encode(state);
    return NextResponse.json({ token });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: "invalid payload", issues: err.issues }, { status: 422 });
    }
    log.error({ err }, "scan save failed");
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
