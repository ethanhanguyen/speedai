"use client";

// Hero — the positioning in one animation: a rough "works-on-my-machine"
// demo chip resolves into a solid production card carrying the four
// standards. One-shot on load; static under reduced motion.
import { motion, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";

const DEMO_LINES = ["> agent.run()", "✔ works on my machine", "…now what?"];

const PROD_LINES = [
  "every action on the record",
  "nothing acts without your approval",
  "quality watched over time",
  "access fenced in by design",
];

const MORPH_DELAY_MS = 1400;

export function Hero(): React.ReactElement {
  const reduced = useReducedMotion();
  const [production, setProduction] = useState(false);

  useEffect(() => {
    if (reduced) {
      return;
    }
    const timer = window.setTimeout(() => setProduction(true), MORPH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [reduced]);

  const showProduction = production || reduced === true;

  return (
    <section className="relative overflow-hidden">
      <div className="bg-grid absolute inset-0" aria-hidden="true" />
      <div className="relative mx-auto max-w-6xl px-6 pb-24 pt-20 sm:pt-28">
        <motion.p
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.5 }}
          className="text-sm font-medium uppercase tracking-widest text-amber-400"
        >
          Production AI systems for small and mid-sized business
        </motion.p>
        <motion.h1
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, delay: 0.1 }}
          className="mt-4 max-w-3xl text-4xl font-bold tracking-tight sm:text-6xl"
        >
          Anyone can build an AI demo.
          <span className="block text-zinc-400">We make it production-ready.</span>
        </motion.h1>
        <motion.p
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, delay: 0.25 }}
          className="mt-5 max-w-2xl text-lg leading-relaxed text-zinc-400"
        >
          We take AI agents from “it works” to “it runs my business” — systems that give your
          team hours back <em className="text-zinc-300">and</em> that you can prove to anyone
          who asks: your staff, your accountant, your clients.
        </motion.p>
        <motion.div
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, delay: 0.4 }}
          className="mt-8 flex flex-wrap items-center gap-4"
        >
          <a
            href="https://app.speedaitech.com/scan"
            className="rounded-lg bg-amber-400 px-6 py-3 text-sm font-semibold text-zinc-950 hover:bg-amber-300"
          >
            Get Your Free Ground Truth Review
          </a>
          <a
            href="https://github.com/ethanhanguyen/speedai"
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-lg border border-zinc-700 px-6 py-3 text-sm font-medium text-zinc-200 hover:border-zinc-500"
          >
            See the operations layer we build on
          </a>
        </motion.div>
        <motion.p
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.6, delay: 0.55 }}
          className="mt-4 text-sm text-zinc-500"
        >
          One short workflow review. You leave with a clear map of what’s safe to automate and
          what isn’t — whether or not we ever work together.
        </motion.p>

        <HeroMorph reduced={reduced === true} showProduction={showProduction} />
      </div>
    </section>
  );
}

function HeroMorph({
  reduced,
  showProduction,
}: {
  reduced: boolean;
  showProduction: boolean;
}): React.ReactElement {
  return (
    <motion.div
      initial={{ opacity: 0, y: 24 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.6, delay: 0.5 }}
      className="mt-14 flex justify-center"
    >
      <motion.div
        animate={{
          borderColor: showProduction ? "rgb(63 98 18)" : "rgb(113 113 122)",
          backgroundColor: showProduction ? "rgb(10 22 14)" : "rgb(24 24 27)",
          borderStyle: showProduction ? "solid" : "dashed",
        }}
        transition={{ duration: 0.7, ease: "easeInOut" }}
        className="w-full max-w-md rounded-2xl border-2 p-6 shadow-2xl"
      >
        <div className="mb-4 flex items-center justify-between text-xs">
          <span className="font-mono uppercase tracking-widest text-zinc-500">
            {showProduction ? "production system" : "prototype"}
          </span>
          <span className={showProduction ? "font-mono text-emerald-400" : "font-mono text-zinc-500"}>
            {showProduction ? "● trusted" : "○ demo"}
          </span>
        </div>
        <ul className="space-y-3 font-mono text-sm sm:text-[15px]">
          {(showProduction ? PROD_LINES : DEMO_LINES).map((line, i) => (
            <motion.li
              key={line}
              initial={reduced ? false : { opacity: 0, x: -8 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.4, delay: showProduction ? i * 0.14 : i * 0.2 }}
              className={showProduction ? "text-zinc-200" : "text-zinc-500"}
            >
              {showProduction ? (
                <span>
                  <span className="mr-2 text-emerald-400">✓</span>
                  {line}
                </span>
              ) : (
                line
              )}
            </motion.li>
          ))}
        </ul>
      </motion.div>
    </motion.div>
  );
}