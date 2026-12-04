"use client";

// Section 03 — The Proof. Three receipts: the retired Dealroom (and why a
// closed demo failed our own standard), a sample Ground Truth Review artifact,
// and the open-source operations layer.
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useState } from "react";
import { Reveal } from "./reveal";

const REPO = "https://github.com/ethanhanguyen/speedai";

export function Proof(): React.ReactElement {
  return (
    <section id="proof" className="border-t border-zinc-800 py-20 sm:py-28">
      <div className="mx-auto max-w-6xl px-6">
        <Reveal>
          <p className="text-sm font-medium uppercase tracking-widest text-zinc-500">03 / The proof</p>
          <h2 className="mt-3 max-w-3xl text-3xl font-bold tracking-tight sm:text-4xl">
            Watch us hold our own standard.
          </h2>
        </Reveal>

        {/* ——— Dealroom teaser ——— */}
        <Reveal delay={0.05}>
          <div className="mt-12 grid gap-8 lg:grid-cols-2">
            <div>
              <h3 className="text-2xl font-bold tracking-tight">The Dealroom, retired on principle.</h3>
              <p className="mt-3 leading-relaxed text-zinc-400">
                Our live demo used to be a closed app: a fictional company, a document set, and one
                AI analysis you could check line by line — behind a domain we controlled. That
                contradicted the standard this page is built on. So we retired it. The demo is the
                repo now: every claim below traces to code you can run yourself.
              </p>
              <ul className="mt-6 space-y-5 text-sm leading-relaxed">
                <li>
                  <p className="font-semibold text-zinc-100">Cite or don’t claim.</p>
                  <p className="mt-1 text-zinc-400">
                    Every statement the AI makes is anchored to a document page — click the
                    citation and read the page yourself. Claims that can’t be verified stay open
                    as unverified. Never quietly asserted.
                  </p>
                </li>
                <li>
                  <p className="font-semibold text-zinc-100">A human stays in command, visibly.</p>
                  <p className="mt-1 text-zinc-400">
                    Watch one judgment call get routed to a review desk instead of guessed at. The
                    approve-or-override decision is yours, and it goes on the record.
                  </p>
                </li>
                <li>
                  <p className="font-semibold text-zinc-100">The caps, stated out loud.</p>
                  <p className="mt-1 text-zinc-400">
                    We’ll tell you exactly what this demo doesn’t do — the parts of real work that
                    stay with your people. No tool does everything; anyone who says otherwise is
                    selling you the next problem.
                  </p>
                </li>
              </ul>
              <p className="mt-2 text-sm text-zinc-500">
                The demo ran on a fictional data room — on purpose. That’s the only way we can
                show you <em>everything</em>, including how the system handles doubt. What it could
                never show: its own source code. That was the tell.
              </p>
              <p className="mt-2 text-sm text-zinc-500">
                It demonstrated two of the four standards — seeing why, and a human in command —
                at page depth. The Ground Truth Review shows you the rest, on your own workflow.
              </p>
              <a
                href={REPO}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-6 inline-block rounded-lg border border-zinc-700 px-5 py-2.5 text-sm font-medium hover:border-zinc-500"
              >
                Watch it in the open instead →
              </a>
            </div>
            <DealroomTeaser />
          </div>
        </Reveal>

        {/* ——— Sample scan artifact ——— */}
        <Reveal>
          <div className="mt-20 grid gap-8 lg:grid-cols-2">
            <HoursRiskMap />
            <div>
              <h3 className="text-2xl font-bold tracking-tight">What the Ground Truth Review produces</h3>
              <p className="mt-3 leading-relaxed text-zinc-400">
                Before we promise anything, we measure. The scan output is an{" "}
                <strong className="text-zinc-200">Hours &amp; Risk Map</strong>: where your team’s
                time actually goes, which processes are safe to automate now, which aren’t yet,
                and what stays human either way.
              </p>
              <ul className="mt-6 space-y-3 text-sm text-zinc-400">
                <li>· Methodology shown — you can see how every line was produced</li>
                <li>· Exclusions stated — what the scan didn’t look at, and why</li>
                <li>· A Defensibility Score — five dimensions, every derivation shown</li>
                <li>· What-stays-human notes on every recommendation</li>
                <li>· Yours to keep — it’s useful even if you never hire us</li>
              </ul>
              <p className="mt-6 text-sm text-zinc-500">
                It’s the same standard the systems are held to, applied to our own first
                deliverable: measured, readable, and honest about its limits.
              </p>
            </div>
          </div>
        </Reveal>

        {/* ——— The measured pilot ——— */}
        <Reveal>
          <div className="mt-20 rounded-xl border border-zinc-800 bg-zinc-900/50 p-6 sm:p-8">
            <p className="font-mono text-xs uppercase tracking-widest text-zinc-500">
              how an engagement runs
            </p>
            <h3 className="mt-2 text-2xl font-bold tracking-tight">
              After the scan: one workflow, measured end to end.
            </h3>
            <p className="mt-3 max-w-3xl leading-relaxed text-zinc-400">
              If the scan shows a workflow worth automating, the next step is a fixed-scope
              pilot — not an open-ended project. One workflow, installed under the four
              standards, measured against your own baseline.
            </p>
            <ul className="mt-6 grid gap-3 text-sm text-zinc-300 sm:grid-cols-2">
              <li>· One workflow, fixed scope — two to four weeks, stated before we start</li>
              <li>· Metrics defined in writing at kickoff, from your baseline</li>
              <li>
                · Ends with a written hours-returned number and a go/no-go decision that is
                yours
              </li>
              <li>
                · An evidence pack — human-gated, fully logged — your practice can show its
                own clients
              </li>
            </ul>
            <p className="mt-6 text-sm text-zinc-500">
              We don&apos;t state a result we didn&apos;t measure: if the number doesn&apos;t
              materialize, the go/no-go is yours with the evidence on the table.
            </p>
          </div>
        </Reveal>

        {/* ——— Open source ——— */}
        <Reveal>
          <div className="mt-20 grid gap-8 lg:grid-cols-2">
            <div>
              <h3 className="text-2xl font-bold tracking-tight">The standard behind the standard</h3>
              <p className="mt-3 leading-relaxed text-zinc-400">
                The operations layer behind our builds is open source. Every claim we make about
                how these systems work — the audit log, the approval gate, the quality watching,
                the fences — traces to code you can inspect and test yourself.
              </p>
              <p className="mt-4 text-lg font-semibold text-zinc-200">
                We don’t ask you to trust us. We ask you to check.
              </p>
              <a
                href={REPO}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-6 inline-block text-sm font-medium text-amber-400 underline underline-offset-4 hover:text-amber-300"
              >
                github.com/ethanhanguyen/speedai →
              </a>
            </div>
            <div className="overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900 shadow-lg">
              <div className="flex items-center gap-1.5 border-b border-zinc-800 px-4 py-2.5">
                <span className="h-3 w-3 rounded-full bg-zinc-700" />
                <span className="h-3 w-3 rounded-full bg-zinc-700" />
                <span className="h-3 w-3 rounded-full bg-zinc-700" />
                <span className="ml-3 font-mono text-xs text-zinc-500">terminal</span>
              </div>
              <pre className="overflow-x-auto p-4 font-mono text-[13px] leading-6 text-zinc-100">
                <span className="text-zinc-500">$ </span>git clone https://github.com/ethanhanguyen/speedai{"\n"}
                <span className="text-zinc-500">$ </span>pnpm install{"\n"}
                <span className="text-zinc-500">$ </span>pnpm dev:console{"\n"}
                <span className="text-zinc-600"># the owner console, live in under a minute — no Docker</span>{"\n"}
                <span className="text-zinc-600"># MIT · every standard on this page traces to a command here</span>
              </pre>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

function DealroomTeaser(): React.ReactElement {
  const reduced = useReducedMotion();
  const [cited, setCited] = useState<number | null>(null);

  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-5">
      <div className="mb-4 flex items-center justify-between">
        <p className="font-mono text-xs uppercase tracking-widest text-zinc-500">diligence read — excerpt</p>
        <p className="font-mono text-xs text-zinc-600">click the citations</p>
      </div>

      <div className="space-y-4 text-sm leading-relaxed text-zinc-300">
        <p>
          The target’s gross margin improved last year
          <CiteChip n={1} active={cited === 1} onClick={() => setCited(cited === 1 ? null : 1)} />
          , driven primarily by supplier consolidation.
        </p>
        <p>
          No customer represents more than a minor share of revenue
          <CiteChip n={2} active={cited === 2} onClick={() => setCited(cited === 2 ? null : 2)} />
          , so concentration risk is low.
        </p>
      </div>

      <AnimatePresence mode="wait">
        {cited === 1 && (
          <motion.div
            key="cite-1"
            initial={reduced ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            {...(reduced ? {} : { exit: { opacity: 0 } })}
            className="mt-4 rounded-lg border border-emerald-400/30 bg-emerald-400/5 px-4 py-3"
          >
            <p className="font-mono text-xs text-emerald-300">cited page — verified</p>
            <p className="mt-1 text-sm text-zinc-300">
              “…supplier base consolidated from several vendors to two primary suppliers…” — the
              claim matches the page.
            </p>
          </motion.div>
        )}
        {cited === 2 && (
          <motion.div
            key="cite-2"
            initial={reduced ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            {...(reduced ? {} : { exit: { opacity: 0 } })}
            className="mt-4 rounded-lg border border-amber-400/40 bg-amber-400/5 px-4 py-3"
          >
            <p className="font-mono text-xs font-semibold text-amber-300">
              cannot be verified against the cited page — held open as unverified
            </p>
            <p className="mt-1 text-sm text-zinc-300">
              The page lists no revenue breakdown. The claim stays open — it is never quietly
              asserted, and it lands on the review desk for a human call.
            </p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function CiteChip({
  n,
  active,
  onClick,
}: {
  n: number;
  active: boolean;
  onClick: () => void;
}): React.ReactElement {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`mx-1 inline-flex h-5 min-w-5 items-center justify-center rounded border align-middle font-mono text-[11px] transition-colors ${
        active
          ? "border-amber-400 bg-amber-400 text-zinc-950"
          : "border-zinc-600 bg-zinc-800 text-amber-300 hover:border-amber-400"
      }`}
      aria-label={`Show citation ${n}`}
    >
      {n}
    </button>
  );
}

function HoursRiskMap(): React.ReactElement {
  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-5">
      <div className="mb-4 flex items-center justify-between">
        <p className="font-mono text-xs uppercase tracking-widest text-zinc-500">hours &amp; risk map — sample</p>
        <p className="font-mono text-xs text-zinc-600">ground truth review output</p>
      </div>

      <p className="text-sm font-semibold text-zinc-100">Where the hours actually go</p>
      <div className="mt-3 space-y-2.5">
        <MapRow label="Documents — reading, filing, re-keying" width="82%" tone="amber" />
        <MapRow label="Scheduling &amp; follow-up chasing" width="64%" tone="amber" />
        <MapRow label="Report assembly from live data" width="46%" tone="amber" />
        <MapRow label="Client-facing judgment work" width="12%" tone="emerald" />
      </div>

      <p className="mt-5 text-sm font-semibold text-zinc-100">What stays human</p>
      <p className="mt-1 text-sm text-zinc-400">
        Exceptions, pricing decisions, anything client-sensitive — flagged to your desk, decided
        by you, on the record.
      </p>

      <p className="mt-5 text-sm font-semibold text-zinc-100">Methodology &amp; limits</p>
      <p className="mt-1 text-sm text-zinc-500">
        Built from a workflow review with your team — shown, not asserted. What we didn’t look
        at is stated. Sample shown is illustrative, not client data.
      </p>
    </div>
  );
}

function MapRow({
  label,
  width,
  tone,
}: {
  label: string;
  width: string;
  tone: "amber" | "emerald";
}): React.ReactElement {
  return (
    <div>
      <p className="mb-1 text-xs text-zinc-400">{label}</p>
      <div className="h-2 overflow-hidden rounded-full bg-zinc-800">
        <div
          className={`h-full rounded-full ${tone === "amber" ? "bg-amber-400/80" : "bg-emerald-400/80"}`}
          style={{ width }}
        />
      </div>
    </div>
  );
}