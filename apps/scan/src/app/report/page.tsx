// The report: rendered ONLY from a signed token whose review pass completed.
// A submitted-but-not-reviewed token shows the honest in-between state — the
// human read happens before the client sees any document. No database: the
// token carries everything.
import type { DecisionDocument } from "@speedai/scan-rubric";
import { buildDecisionDocument, ScanInputSchema } from "@speedai/scan-rubric";
import Link from "next/link";
import { scanContext } from "../../server/context.ts";
import { DocumentView } from "../../components/DocumentView";
import { PilotCta, PrintButton } from "../../components/ReportActions";

// Per-request data (token-verified state) — never cached.
export const dynamic = "force-dynamic";

export default async function ReportPage({ searchParams }: { searchParams: Promise<{ t?: string }> }): Promise<React.ReactElement> {
  const { t: token } = await searchParams;
  const ctx = scanContext();
  const state = token === undefined ? null : ctx.tokens.decode(token);

  if (state === null || state.stage1 === undefined || state.stage2 === undefined || state.stage2.length === 0) {
    return (
      <main className="mx-auto max-w-3xl px-6 py-16">
        <h1 className="text-2xl font-bold">No decision document here.</h1>
        <p className="mt-2 text-stone-600">This link does not carry a complete scan. Finish the wizard or open the link from your email.</p>
        <Link href="/" className="mt-6 inline-block text-sm text-amber-700 underline underline-offset-4">
          back to the scan
        </Link>
      </main>
    );
  }

  if (state.status !== "reviewed") {
    return (
      <main className="mx-auto max-w-3xl px-6 py-16">
        <h1 className="text-2xl font-bold">Received — a human is reading it.</h1>
        <p className="mt-2 text-stone-600">
          Your Ground Truth Review goes through a human review pass before you see the document. It arrives by email from{" "}
          {ctx.settings.scan.notifyEmail !== undefined ? (
            <span className="font-mono text-sm">{ctx.settings.scan.notifyEmail}</span>
          ) : (
            <span className="font-mono text-sm">the review mailbox configured for this deployment</span>
          )}{" "}
          — that pass is the point of the tool.
        </p>
        <p className="mt-2 text-sm text-stone-500">One email when it is ready. No sequences.</p>
        <Link href="/" className="mt-6 inline-block text-sm text-amber-700 underline underline-offset-4">
          back to the scan
        </Link>
      </main>
    );
  }

  const parsed = ScanInputSchema.safeParse({ triage: state.stage1, workflows: state.stage2 });
  if (!parsed.success) {
    return (
      <main className="mx-auto max-w-3xl px-6 py-16">
        <h1 className="text-2xl font-bold">This link carries an incomplete scan.</h1>
        <Link href="/" className="mt-6 inline-block text-sm text-amber-700 underline underline-offset-4">
          back to the scan
        </Link>
      </main>
    );
  }

  const document: DecisionDocument = buildDecisionDocument(parsed.data);
  return (
    <main>
      <div className="no-print mx-auto max-w-3xl px-6 pt-12">
        <div className="flex items-center justify-between">
          <p className="text-sm text-stone-500">Reviewed and delivered — printed below.</p>
          <div className="flex gap-3">
            <PrintButton />
            <PilotCta />
          </div>
        </div>
      </div>
      <DocumentView document={document} />
    </main>
  );
}
