// Session store: create, resume, save, submit. Structural data only — the store
// rejects payloads carrying file uploads or oversized text by schema validation
// upstream; nothing here writes anything but what the schemas allow.
import { and, desc, eq, gte, sql } from "drizzle-orm";
import type { DecisionDocument, ScanInput, TriageInput, WorkflowDiagnosis } from "@speedai/scan-rubric";
import type { ScanDb, ScanSessionRow } from "./db.ts";
import { scanSessions } from "./db.ts";

export class RateLimitedError extends Error {
  constructor() {
    super("daily submission limit reached for this network");
  }
}

export class NotFoundError extends Error {
  constructor() {
    super("no scan session for that token");
  }
}

export async function createSession(db: ScanDb, ipHash: string, stage1: TriageInput): Promise<string> {
  const rows = await db.insert(scanSessions).values({ id: crypto.randomUUID(), ipHash, stage1, stage2: [] }).returning({ id: scanSessions.id });
  const row = rows[0];
  if (!row) {
    throw new Error("insert returned no row");
  }
  return row.id;
}

export async function getSession(db: ScanDb, id: string): Promise<ScanSessionRow | null> {
  const rows = await db.select().from(scanSessions).where(eq(scanSessions.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function saveProgress(
  db: ScanDb,
  id: string,
  patch: { stage1?: TriageInput | undefined; stage2?: WorkflowDiagnosis[] | undefined },
): Promise<void> {
  const values: Partial<{ stage1: unknown; stage2: unknown; updatedAt: Date }> = { updatedAt: new Date() };
  if (patch.stage1 !== undefined) {
    values.stage1 = patch.stage1;
  }
  if (patch.stage2 !== undefined) {
    values.stage2 = patch.stage2;
  }
  await db.update(scanSessions).set(values).where(eq(scanSessions.id, id));
}

/**
 * Finalize a session: validate the complete input, build the document, store it.
 * The rate limit counts submissions (not drafts) per client network per day —
 * the human review budget is the thing being protected.
 */
export async function submitSession(
  db: ScanDb,
  id: string,
  input: ScanInput,
  opts: { email: string; consent: boolean; rateLimitPerDay: number },
): Promise<DecisionDocument> {
  const session = await getSession(db, id);
  if (!session) {
    throw new NotFoundError();
  }
  const recent = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(scanSessions)
    .where(
      and(
        eq(scanSessions.ipHash, session.ipHash),
        eq(scanSessions.status, "submitted"),
        gte(scanSessions.createdAt, new Date(Date.now() - 24 * 60 * 60 * 1000)),
      ),
    );
  if (Number(recent[0]?.n ?? 0) >= opts.rateLimitPerDay) {
    throw new RateLimitedError();
  }
  const { buildDecisionDocument } = await import("@speedai/scan-rubric");
  const document = buildDecisionDocument(input);
  await db
    .update(scanSessions)
    .set({ status: "submitted", stage1: input.triage, stage2: input.workflows, email: opts.email, consent: opts.consent, document, updatedAt: new Date() })
    .where(eq(scanSessions.id, id));
  return document;
}

/** Recent submissions — the human review queue (newest first). */
export async function reviewQueue(db: ScanDb, limit: number): Promise<ScanSessionRow[]> {
  return db
    .select()
    .from(scanSessions)
    .where(eq(scanSessions.status, "submitted"))
    .orderBy(desc(scanSessions.updatedAt))
    .limit(limit);
}
