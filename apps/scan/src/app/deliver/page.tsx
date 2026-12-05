// The deliver page — the owner's action surface, reached only from the review
// email (the reviewed-status token exists nowhere else). This page IS the human
// review pass: the document, the deterministic findings to check, an explicit
// acknowledgment before delivery, and the correction path for wrong answers.
import type { DecisionDocument } from "@speedai/scan-rubric";
import { buildDecisionDocument, reviewFindings, ScanInputSchema, type ReviewFinding } from "@speedai/scan-rubric";
import { scanContext } from "../../server/context.ts";
import { DeliverButton } from "../../components/DeliverButton";
import { DocumentView } from "../../components/DocumentView";

export const dynamic = "force-dynamic";

export default async function DeliverPage({ searchParams }: { searchParams: Promise<{ t?: string }> }): Promise<React.ReactElement> {
  const { t: token } = await searchParams;
  const ctx = scanContext();
  const state = token === undefined ? null : ctx.tokens.decode(token);

  if (token === undefined || state === null || state.status !== "reviewed" || state.stage1 === undefined || state.stage2 === undefined || state.email === undefined) {
    return (
      <main className="mx-auto max-w-3xl px-6 py-16">
        <h1 className="text-2xl font-bold">This is not a deliverable link.</h1>
        <p className="mt-2 text-stone-600">Deliver links come from the review email only.</p>
      </main>
    );
  }

  const parsed = ScanInputSchema.safeParse({ triage: state.stage1, workflows: state.stage2 });
  if (!parsed.success) {
    return (
      <main className="mx-auto max-w-3xl px-6 py-16">
        <h1 className="text-2xl font-bold">This link carries an incomplete scan.</h1>
      </main>
    );
  }
  const clientEmail: string = state.email;

  const document: DecisionDocument = buildDecisionDocument(parsed.data);
  const findings: readonly ReviewFinding[] = reviewFindings(parsed.data);
  return (
    <main>
      <div className="no-print mx-auto max-w-3xl px-6 pt-12">
        <p className="font-mono text-xs uppercase tracking-widest text-stone-400">owner review pass</p>
        <h1 className="mt-2 text-2xl font-bold tracking-tight">Check the findings, then deliver.</h1>
        <p className="mt-2 text-sm text-stone-600">
          The full document is below. The checks are stated rules over the client&apos;s answers — deliver only after reading them; the button will not
          skip them. Delivering sends the client this document&apos;s link — one email, no sequences.
        </p>
        <FindingsPanel findings={findings} />
        <div className="mt-4">
          <DeliverButton token={token} clientEmail={clientEmail} findingIds={findings.map((f) => f.id)} />
        </div>
        <CorrectionNote token={token} />
      </div>
      <DocumentView document={document} />
    </main>
  );
}

function FindingsPanel({ findings }: { findings: readonly ReviewFinding[] }): React.ReactElement {
  return (
    <div className="mt-4 rounded-xl border border-stone-300 bg-stone-50 p-4">
      {findings.length === 0 ? (
        <p className="text-sm text-stone-600">
          No findings — the answers are internally consistent. Still read the document: you are the pass.
        </p>
      ) : (
        <ul className="space-y-2 text-sm text-stone-700">
          {findings.map((finding) => (
            <li key={finding.id}>
              · <strong className="capitalize">{finding.severity}</strong> — {finding.statement}
              <span className="ml-1 font-mono text-xs text-stone-400">({finding.questionIds.join(", ")})</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function CorrectionNote({ token }: { token: string }): React.ReactElement {
  return (
    <div className="mt-4 rounded-xl border border-stone-200 bg-white p-4 text-sm text-stone-600">
      <p>
        Something wrong with the answers? <a href={`/scan?from=${encodeURIComponent(token)}`} className="text-amber-700 underline underline-offset-4">Start a corrected scan</a> —
        prefilled from this session for the client to fix.
      </p>
      <p className="mt-2 text-xs text-stone-500">
        Stateless links cannot be revoked: until you delete the earlier review email, its deliver link still sends the earlier document. Deleting that
        email is the supersession procedure.
      </p>
    </div>
  );
}
