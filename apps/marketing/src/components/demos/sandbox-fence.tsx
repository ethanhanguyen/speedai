"use client";

// Standard 4 micro-demo — "It only touches what it should."
// A request tries to leave the contained environment; the fence holds,
// the attempt is logged. Loops quietly.
import { motion, useReducedMotion } from "motion/react";

const CYCLE_SECONDS = 4.5;
const BURST_AT = 1.6; // fraction of the cycle where the escape attempt peaks

export function SandboxFence(): React.ReactElement {
  const reduced = useReducedMotion();

  if (reduced) {
    return <StaticFence />;
  }

  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-5">
      <div className="mb-4 flex items-center justify-between">
        <p className="font-mono text-xs uppercase tracking-widest text-zinc-500">contained environment</p>
        <p className="font-mono text-xs text-zinc-600">least access, hard rules</p>
      </div>

      <div className="fence relative flex h-44 items-center justify-center rounded-lg">
        <span className="absolute -top-3 left-3 bg-zinc-950 px-2 font-mono text-xs text-zinc-500">
          what the job requires
        </span>

        {/* the request — travels toward the fence, bounces back */}
        <motion.div
          className="absolute h-3 w-3 rounded-full bg-amber-400"
          style={{ left: "50%", top: "50%", marginLeft: "-6px", marginTop: "-6px" }}
          animate={{
            x: ["0px", "0px", "118px", "96px", "0px", "0px"],
            y: ["0px", "-8px", "-8px", "-8px", "0px", "0px"],
            backgroundColor: [
              "rgb(251 191 36)",
              "rgb(251 191 36)",
              "rgb(248 113 113)",
              "rgb(248 113 113)",
              "rgb(251 191 36)",
              "rgb(251 191 36)",
            ],
          }}
          transition={{
            duration: CYCLE_SECONDS,
            times: [0, 0.25, BURST_AT / CYCLE_SECONDS, 0.5, 0.7, 1],
            repeat: Infinity,
            ease: "easeInOut",
          }}
        />

        {/* the fence pulses when the attempt peaks */}
        <motion.div
          className="fence absolute inset-0 rounded-lg"
          animate={{ boxShadow: ["0 0 0 0 rgba(248,113,113,0)", "0 0 0 6px rgba(248,113,113,0.25)", "0 0 0 0 rgba(248,113,113,0)"] }}
          transition={{ duration: CYCLE_SECONDS, times: [0, BURST_AT / CYCLE_SECONDS, 0.6], repeat: Infinity }}
        />
      </div>

      <motion.p
        animate={{ opacity: [0, 0, 1, 1, 0] }}
        transition={{ duration: CYCLE_SECONDS, times: [0, 0.45, 0.55, 0.85, 1], repeat: Infinity }}
        className="mt-4 font-mono text-xs text-red-300"
      >
        blocked · logged · brought to your attention
      </motion.p>
      <p className="mt-2 text-xs text-zinc-600">
        Trick attempts — through an email, an attachment, a link — hit the same fence.
      </p>
    </div>
  );
}

function StaticFence(): React.ReactElement {
  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-5">
      <p className="font-mono text-xs uppercase tracking-widest text-zinc-500">contained environment</p>
      <div className="fence mt-4 rounded-lg p-4">
        <p className="font-mono text-sm text-zinc-200">request → outside its job</p>
        <p className="mt-2 font-mono text-sm text-red-300">blocked · logged · brought to your attention</p>
      </div>
      <p className="mt-3 text-xs text-zinc-600">
        Trick attempts — through an email, an attachment, a link — hit the same fence.
      </p>
    </div>
  );
}