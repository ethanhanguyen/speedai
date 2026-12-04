// The Decision Document view — a reading surface with print CSS. "Save as PDF"
// is the browser's print dialog; zero PDF dependencies, by plan.
import Link from "next/link";
import type { DecisionDocument, DimensionScore, WorkflowDefensibility } from "@speedai/scan-rubric";
import { scanContext } from "../../../server/context.ts";
import { getSession } from "../../../server/store.ts";
import { PilotCta, PrintButton } from "../../../components/ReportActions";

// Per-request data (token-verified session) — never cached.
export const dynamic = "force-dynamic";

export default async function ReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ t?: string }>;
}): Promise<React.ReactElement> {
  const { id } = await params;
  const { t: token } = await searchParams;
  const ctx = scanContext();
  const sessionId = token === undefined ? null : ctx.tokens.verify(token);
  const session = sessionId === null ? null : await getSession(ctx.db, id);
  const document = (session?.document ?? null) as DecisionDocument | null;

  if (session === null || document === null) {
    return (
      <main className="mx-auto max-w-3xl px-6 py-16">
        <h1 className="text-2xl font-bold">No decision document here yet.</h1>
        <p className="mt-2 text-stone-600">The scan exists, but no reviewed document is attached — finish the wizard or wait for the human review pass.</p>
        <Link href="/" className="mt-6 inline-block text-sm text-amber-700 underline underline-offset-4">
          back to the scan
        </Link>
      </main>
    );
  }

  return (
    <main className="print-page mx-auto max-w-3xl px-6 py-12">
      <header>
        <p className="font-mono text-xs uppercase tracking-widest text-stone-400">ground truth review — decision document</p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight">{document.triage.verdict === "not-yet" ? "Not yet — and here is exactly why" : "Your workflow, measured"}</h1>
        <p className="mt-3 text-sm leading-relaxed text-stone-600">{document.method}</p>
        <div className="no-print mt-4 flex gap-3">
          <PrintButton />
          <PilotCta />
        </div>
      </header>

      <Section title="1 · Verdict">
        <p className="text-sm">
          Triage: <strong className="capitalize">{document.triage.verdict}</strong> · fit score {document.triage.fitScore}/100
        </p>
        <ul className="mt-2 space-y-1 text-sm text-stone-600">
          {document.triage.reasons.map((reason) => (
            <li key={reason}>· {reason}</li>
          ))}
        </ul>
      </Section>

      <Section title="2 · Hours & Risk Map">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-stone-300 text-left text-stone-500">
              <th className="py-2 pr-3 font-medium">Workflow</th>
              <th className="py-2 pr-3 font-medium">Cases/wk</th>
              <th className="py-2 pr-3 font-medium">Min/case</th>
              <th className="py-2 pr-3 font-medium">Hours/wk</th>
              <th className="py-2 pr-3 font-medium">Hours/yr</th>
              <th className="py-2 font-medium">Risk tier</th>
            </tr>
          </thead>
          <tbody>
            {document.hoursRiskMap.rows.map((row) => (
              <tr key={row.workflow} className="border-b border-stone-200">
                <td className="py-2 pr-3 font-medium">{row.workflow}</td>
                <td className="py-2 pr-3">{row.volumePerWeek}</td>
                <td className="py-2 pr-3">{row.minutesPerCase}</td>
                <td className="py-2 pr-3">{row.hoursPerWeek}</td>
                <td className="py-2 pr-3">{row.annualHours}</td>
                <td className="py-2 capitalize">{row.riskTier}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-sm text-stone-600">
          Total: {document.hoursRiskMap.totalHoursPerWeek} hours/week. Annualized over a stated {document.hoursRiskMap.annualizationWeeks} weeks. Every
          figure is your own current-state answer — client-reported, not projected savings.
        </p>
      </Section>

      <Section title="3 · Defensibility Score">
        {document.defensibility.perWorkflow.map((wf) => (
          <DefensibilityBlock key={wf.workflow} wf={wf} />
        ))}
        <p className="mt-3 text-sm text-stone-600">
          Caps, stated: automate-now requires ≥ {document.defensibility.automateMinimum}/20; no pilot is recommended below{" "}
          {document.defensibility.pilotMinimum}/20.
        </p>
      </Section>

      <Section title="4 · What stays human">
        <ul className="space-y-2 text-sm text-stone-700">
          {document.humanRegister.map((row) => (
            <li key={row.item}>
              · <strong>{row.item}</strong> — {row.why}
            </li>
          ))}
        </ul>
      </Section>

      <Section title="5 · Go/no-go frame">
        {document.goNoGo.rows.map((row) => (
          <p key={row.workflow} className="mt-2 text-sm">
            <strong className="capitalize">{row.workflow}:</strong> {row.call}
            <ul className="mt-1 ml-4 list-disc text-stone-600">
              {row.gates.map((gate) => (
                <li key={gate} className="text-sm">
                  {gate}
                </li>
              ))}
            </ul>
          </p>
        ))}
        <p className="mt-3 font-mono text-xs uppercase tracking-widest text-stone-400">caps</p>
        <ul className="space-y-1 text-sm text-stone-600">
          {document.goNoGo.caps.map((cap) => (
            <li key={cap}>· {cap}</li>
          ))}
        </ul>
      </Section>

      <Section title="6 · Measured results">
        {document.measuredResults === undefined ? (
          <p className="text-sm text-stone-600">None yet. This document makes no projections — measured numbers appear here only when they have sources.</p>
        ) : (
          <ul className="space-y-1 text-sm text-stone-700">
            {document.measuredResults.map((result) => (
              <li key={result.metric}>
                · {result.metric}: <strong>{result.value}</strong> — source: {result.source}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Exclusions">
        <ul className="space-y-1 text-sm text-stone-600">
          {document.exclusions.map((line) => (
            <li key={line}>· {line}</li>
          ))}
        </ul>
      </Section>

      <Section title="Measurement taxonomy">
        <p className="text-sm text-stone-600">If a pilot follows, these are the metrics it measures — identical to the baseline this scan captured:</p>
        <ul className="mt-2 space-y-2 text-sm text-stone-700">
          {document.taxonomy.map((metric) => (
            <li key={metric.id}>
              · <strong className="font-mono">{metric.id}</strong> ({metric.unit}) — {metric.definition}
            </li>
          ))}
        </ul>
      </Section>

      <p className="no-print mt-10 border-t border-stone-200 pt-6 text-xs text-stone-400">
        Generated deterministically from your answers by the published rubric — every derivation is in the open-source repo.
      </p>
    </main>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }): React.ReactElement {
  return (
    <section className="print-section mt-10 border-t border-stone-200 pt-6">
      <h2 className="text-lg font-bold tracking-tight">{title}</h2>
      <div className="mt-3">{children}</div>
    </section>
  );
}

function DefensibilityBlock({ wf }: { wf: WorkflowDefensibility }): React.ReactElement {
  return (
    <div className="mt-4 rounded-xl border border-stone-200 bg-white p-4">
      <p className="flex items-baseline justify-between font-medium">
        {wf.workflow}
        <span className="font-mono text-sm text-stone-500">
          {wf.total}/20 · {wf.verdict}
        </span>
      </p>
      <ul className="mt-2 space-y-1 text-sm text-stone-600">
        {wf.dimensions.map((d: DimensionScore) => (
          <li key={d.dimension}>
            · <strong>{d.dimension}</strong> {d.score}/4 — {d.note}
          </li>
        ))}
      </ul>
    </div>
  );
}
