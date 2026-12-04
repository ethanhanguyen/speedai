// The deliver page — the owner's action surface, reached only from the review
// email (the reviewed-status token exists nowhere else). Shows the document
// preview and a single button that emails the client their copy.
import type { DecisionDocument } from "@speedai/scan-rubric";
import { buildDecisionDocument, ScanInputSchema } from "@speedai/scan-rubric";
import { scanContext } from "../../server/context.ts";
import { DeliverButton } from "../../components/DeliverButton";
import { DocumentView } from "../../components/DocumentView";

export const dynamic = "force-dynamic";

export default async function DeliverPage({ searchParams }: { searchParams: Promise<{ t?: string }> }): Promise<React.ReactElement> {
  const { t: token } = await searchParams;
  const ctx = scanContext();
  const state = token === undefined ? null : ctx.tokens.decode(token);

  if (token === undefined || state === null || state.status !== "reviewed" || state.stage1 === undefined || state.stage2 === undefined) {
    return (
      <main className="mx-auto max-w-3xl px-6 py-16">
        <h1 className="text-2xl font-bold">This is not a deliverable link.</h1>
        <p className="mt-2 text-stone-600">Deliver links come from the review email only.</p>
      </main>
    );
  }
  if (state.email === undefined) {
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
  return (
    <main>
      <div className="no-print mx-auto max-w-3xl px-6 pt-12">
        <p className="font-mono text-xs uppercase tracking-widest text-stone-400">owner review pass</p>
        <h1 className="mt-2 text-2xl font-bold tracking-tight">Read it, then deliver.</h1>
        <p className="mt-2 text-sm text-stone-600">
          The full document is below. If a derivation looks wrong, it traces to the client&apos;s answers — the derivation is printed next to every
          number. Delivering sends the client this document&apos;s link — one email, no sequences.
        </p>
        <div className="mt-4">
          <DeliverButton token={token} clientEmail={clientEmail} />
        </div>
      </div>
      <DocumentView document={document} />
    </main>
  );
}
