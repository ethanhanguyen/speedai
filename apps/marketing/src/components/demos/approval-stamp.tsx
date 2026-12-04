"use client";

// Standard 2 micro-demo — "Nothing consequential happens without you."
// A mock approval request: approve or reject, and the decision visibly
// lands on the record with attribution. Replayable.
import { motion, useReducedMotion } from "motion/react";
import { useState } from "react";

type Decision = "waiting" | "approved" | "rejected";

export function ApprovalStamp(): React.ReactElement {
  const reduced = useReducedMotion();
  const [decision, setDecision] = useState<Decision>("waiting");

  const decided = decision !== "waiting";

  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-5">
      <div className="mb-4 flex items-center justify-between">
        <p className="font-mono text-xs uppercase tracking-widest text-zinc-500">approval request</p>
        <p className="font-mono text-xs text-zinc-600">arrives where you already are</p>
      </div>

      <div className="rounded-lg border border-zinc-800 bg-zinc-950 p-4">
        <p className="text-sm font-medium text-zinc-200">Draft reply — pricing question</p>
        <p className="mt-1 text-sm text-zinc-500">
          Ready to send to your client. One judgment call, routed to your desk instead of guessed.
        </p>

        <motion.div
          animate={{ opacity: decided ? 0.45 : 1 }}
          transition={{ duration: 0.3 }}
          className="mt-4 flex gap-3"
        >
          <button
            type="button"
            disabled={decided}
            onClick={() => setDecision("approved")}
            className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed"
          >
            Approve &amp; send
          </button>
          <button
            type="button"
            disabled={decided}
            onClick={() => setDecision("rejected")}
            className="rounded-lg border border-zinc-600 px-4 py-2 text-sm font-medium text-zinc-300 hover:border-zinc-400 disabled:cursor-not-allowed"
          >
            Reject
          </button>
        </motion.div>

        {decided && (
          <motion.div
            initial={reduced ? false : { scale: 1.6, opacity: 0, rotate: -14 }}
            animate={{ scale: 1, opacity: 1, rotate: -8 }}
            transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 320, damping: 16 }}
            className={`mt-4 inline-block rounded-md border-2 px-4 py-1.5 font-mono text-sm font-bold uppercase tracking-widest ${
              decision === "approved"
                ? "border-emerald-400 text-emerald-400"
                : "border-red-400 text-red-400"
            }`}
          >
            {decision}
          </motion.div>
        )}
      </div>

      {decided && (
        <motion.p
          initial={reduced ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, delay: 0.25 }}
          className="mt-4 font-mono text-xs text-zinc-500"
        >
          decision recorded · attributed to you · audited —{" "}
          <button
            type="button"
            onClick={() => setDecision("waiting")}
            className="text-zinc-400 underline underline-offset-2 hover:text-zinc-200"
          >
            replay
          </button>
        </motion.p>
      )}
      {!decided && (
        <p className="mt-4 text-xs text-zinc-600">
          Try it — the demo decision is real the way the system’s decisions are real: signed,
          attributed, permanent.
        </p>
      )}
    </div>
  );
}