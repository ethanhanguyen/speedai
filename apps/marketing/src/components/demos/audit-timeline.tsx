"use client";

// Standard 1 micro-demo — "You can always see why."
// A miniature append-only audit log: steps appear in sequence; tapping a
// step reveals the "why" behind it. No parallel state, no fake numbers.
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useState } from "react";

interface LogStep {
  label: string;
  note: string;
  why: string;
}

const STEPS: ReadonlyArray<LogStep> = [
  {
    label: "email in",
    note: "A new message arrives from a client address.",
    why: "Intake is recorded with its source — the log starts before any decision is made.",
  },
  {
    label: "classified",
    note: "Routed as: action needed — pricing question.",
    why: "The rule that fired is on the record: your pricing-language rule, not a guess.",
  },
  {
    label: "draft written",
    note: "A reply is drafted and held for review.",
    why: "Built from the message and your past replies — every input it used is logged.",
  },
  {
    label: "waiting — your sign-off",
    note: "Sending is a consequential action. It waits for you.",
    why: "Hard rule: nothing leaves the business without a recorded human decision.",
  },
  {
    label: "approved by you",
    note: "Your decision is recorded with your name — and the run completes.",
    why: "Approval is an operation: request, decision, attribution. Replayable forever.",
  },
];

export function AuditTimeline(): React.ReactElement {
  const reduced = useReducedMotion();
  const [open, setOpen] = useState<number | null>(null);

  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-5">
      <div className="mb-4 flex items-center justify-between">
        <p className="font-mono text-xs uppercase tracking-widest text-zinc-500">audit log</p>
        <p className="font-mono text-xs text-zinc-600">append-only · tap any step</p>
      </div>
      <ol className="relative space-y-2 border-l border-zinc-800 pl-5">
        {STEPS.map((step, i) => (
          <motion.li
            key={step.label}
            initial={reduced ? false : { opacity: 0, x: -12 }}
            whileInView={{ opacity: 1, x: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.4, delay: i * 0.18 }}
            className="relative"
          >
            <span className="absolute -left-[26px] top-2 h-2.5 w-2.5 rounded-full border border-zinc-950 bg-amber-400" />
            <button
              type="button"
              onClick={() => setOpen(open === i ? null : i)}
              className="w-full rounded-lg px-3 py-2 text-left transition-colors hover:bg-zinc-800/60"
            >
              <p className="font-mono text-sm text-zinc-100">{step.label}</p>
              <p className="text-sm text-zinc-500">{step.note}</p>
            </button>
            <AnimatePresence>
              {open === i && (
                <motion.div
                  initial={reduced ? false : { opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  {...(reduced ? {} : { exit: { opacity: 0, height: 0 } })}
                  transition={{ duration: 0.3 }}
                  className="overflow-hidden"
                >
                  <p className="mb-2 rounded-lg border border-amber-400/25 bg-amber-400/5 px-3 py-2 text-sm text-amber-200">
                    <span className="font-semibold">why:</span> {step.why}
                  </p>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.li>
        ))}
      </ol>
      <p className="mt-4 border-t border-zinc-800 pt-3 text-xs text-zinc-500">
        The record is a projection of one event log — the same log your console, your exports,
        and your quality reports read from. There is no second version of the truth.
      </p>
    </div>
  );
}