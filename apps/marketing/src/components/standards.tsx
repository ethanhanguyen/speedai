"use client";

// Section 02 — The Four Standards. Buyer-first names; each card pairs the
// benefit copy with a working miniature of the mechanism. Cards reveal
// staggered; each carries a "what stays human" footer and a verify pointer.
import { Reveal } from "./reveal";
import { AuditTimeline } from "./demos/audit-timeline";
import { ApprovalStamp } from "./demos/approval-stamp";
import { DriftChart } from "./demos/drift-chart";
import { SandboxFence } from "./demos/sandbox-fence";
import type { ReactNode } from "react";

interface Standard {
  index: string;
  name: string;
  copy: string;
  staysHuman: string;
  demo: ReactNode;
}

const STANDARDS: ReadonlyArray<Standard> = [
  {
    index: "01",
    name: "You can always see why",
    copy: "Your system keeps a complete, readable record of what it did, why, and on whose instruction. Ask “why did it send that email” and you get the actual answer — the input, the decision, the steps — not a shrug. Your staff can read it. Your accountant can export it.",
    staysHuman:
      "The record exists so you stay the final interpreter. Nothing happens in your business that only the software understands.",
    demo: <AuditTimeline />,
  },
  {
    index: "02",
    name: "Nothing consequential happens without you",
    copy: "The system drafts, sorts, prepares, and flags. Anything that acts on the outside world — sends, spends, commits, deletes — waits for your sign-off. It comes to you where you already are, in plain language. One reply approves or rejects it, and your decision goes on the record with your name on it. If it's unsure, it asks you instead of guessing.",
    staysHuman:
      "Every judgment call that matters is yours. The system's job is to make those calls easy — not to make them for you.",
    demo: <ApprovalStamp />,
  },
  {
    index: "03",
    name: "It stays right — or you hear it first",
    copy: "Sampled work is checked continuously: is it still accurate, still following your rules, still drifting? If quality moves the wrong way, you hear it from us first, with the evidence — before your clients notice. “It worked when we set it up” is not an acceptable answer, and we don't accept it from ourselves.",
    staysHuman:
      "Standards are yours. We measure against what you consider right, defined in writing at kickoff — and if we miss the mark, fixing it is our work, not an upsell.",
    demo: <DriftChart />,
  },
  {
    index: "04",
    name: "It only touches what it should",
    copy: "An AI agent gets access to what its job requires — nothing more. Hard rules define what it may and may not do, and it works inside a contained environment, so a mistake or a malicious instruction can't reach the rest of your business. If someone tries to trick it — through an email, an attachment, a link — the rules hold, the attempt is logged, and it comes to your attention.",
    staysHuman:
      "Trust is verified, not granted. You can review the fence anytime — and change it, because it's your fence.",
    demo: <SandboxFence />,
  },
];

export function Standards(): React.ReactElement {
  return (
    <section id="standards" className="border-t border-zinc-800 py-20 sm:py-28">
      <div className="mx-auto max-w-6xl px-6">
        <Reveal>
          <p className="text-sm font-medium uppercase tracking-widest text-zinc-500">
            02 / What we build
          </p>
          <h2 className="mt-3 max-w-3xl text-3xl font-bold tracking-tight sm:text-4xl">
            Every system we build meets four standards. Non-negotiable, yours to verify.
          </h2>
        </Reveal>

        <div className="mt-14 space-y-16">
          {STANDARDS.map((standard, i) => (
            <Reveal key={standard.index} delay={i * 0.05}>
              <div className="grid items-center gap-8 lg:grid-cols-2">
                <div className={i % 2 === 1 ? "lg:order-2" : ""}>
                  <p className="font-mono text-sm text-amber-400">{standard.index}</p>
                  <h3 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">{standard.name}</h3>
                  <p className="mt-4 leading-relaxed text-zinc-400">{standard.copy}</p>
                  <div className="mt-5 rounded-lg border-l-2 border-amber-400/60 bg-zinc-900/60 px-4 py-3">
                    <p className="text-sm leading-relaxed text-zinc-300">
                      <span className="font-semibold text-amber-300">What stays human: </span>
                      {standard.staysHuman}
                    </p>
                  </div>
                </div>
                <div className={i % 2 === 1 ? "lg:order-1" : ""}>{standard.demo}</div>
              </div>
            </Reveal>
          ))}
        </div>

        <Reveal>
          <div className="mt-16 border-t border-zinc-800 pt-10">
            <p className="max-w-3xl text-lg leading-relaxed text-zinc-300">
              <span className="font-semibold text-zinc-100">What happens after handover?</span> The
              system, its records, and its console are yours — you can self-serve everything shown
              above. If you want us to keep watching, quality watching is a defined, written
              engagement — never a surprise retainer. Either way, the standards don’t expire with
              our attendance: they’re built into the system itself.
            </p>
            <p className="mt-4 text-sm text-zinc-500">
              Working in a regulated space? The Ground Truth Review is where we tell you plainly
              what we can and can&apos;t take on — and the tool that runs it is as inspectable as
              everything else we ship:
            </p>
            <div className="mt-6 rounded-xl border border-zinc-800 bg-zinc-900/50 p-6">
              <p className="text-lg font-semibold text-zinc-100">The Ground Truth Review, in the open</p>
              <ul className="mt-3 max-w-3xl space-y-1.5 text-sm text-zinc-400">
                <li>· A published rubric scores your answers — deterministic code, no AI inference; identical answers always produce an identical document.</li>
                <li>· Structure only: counts, minutes, states. No uploads, no documents, no names.</li>
                <li>· Nothing is stored — answers travel in signed tokens; email is the only delivery.</li>
                <li>· A human reads every document before you see it — and &ldquo;not yet&rdquo; is a real verdict that names exactly what is missing.</li>
              </ul>
              <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2">
                <a
                  href="https://app.speedaitech.com/scan"
                  className="text-sm font-medium text-amber-400 underline underline-offset-4 hover:text-amber-300"
                >
                  Run the Ground Truth Review →
                </a>
                <a
                  href="https://github.com/ethanhanguyen/speedai/blob/main/docs/scan-rubric.md"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sm text-zinc-400 underline underline-offset-4 hover:text-zinc-200"
                >
                  Read the published rubric →
                </a>
              </div>
            </div>
            <div className="mt-8 rounded-xl border border-zinc-800 bg-zinc-900/50 p-6">
              <p className="text-lg font-semibold text-zinc-100">
                These aren’t our marketing. They’re our definition of done.
              </p>
              <p className="mt-2 max-w-3xl text-zinc-400">
                Each standard has a published checklist — what we build, how you verify it, what
                stays human. If a system can’t meet all four, we don’t call it production-ready,
                and we won’t sell it to you as finished.
              </p>
              <a
                href="https://github.com/ethanhanguyen/speedai/blob/main/docs/standards.md"
                target="_blank"
                rel="noopener noreferrer"
                className="mt-4 inline-block text-sm font-medium text-amber-400 underline underline-offset-4 hover:text-amber-300"
              >
                Read how we verify each standard →
              </a>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}