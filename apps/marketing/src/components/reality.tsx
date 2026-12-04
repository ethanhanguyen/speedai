"use client";

// Section 01 — The Reality. A scroll-pinned sequence: each of the four owner
// questions types itself out, its failure state appears, then its payoff.
// The pin is plain `position: sticky` driven by motion's useScroll — no
// extra scroll library. Reduced motion renders all beats statically.
import { motion, useMotionValueEvent, useReducedMotion, useScroll } from "motion/react";
import { useEffect, useRef, useState } from "react";
import Typed from "typed.js";

interface Beat {
  question: string;
  failure: string;
  payoff: string;
}

const BEATS: ReadonlyArray<Beat> = [
  {
    question: "Why did it do that?",
    failure:
      "The action happened. The reasoning is gone. You're running a system you can't explain — to yourself, your staff, or your accountant.",
    payoff: "A system you can explain to anyone.",
  },
  {
    question: "Did anyone approve this?",
    failure:
      "An AI tool that can act can mis-act. If the answer to “who signed off on this?” is “the software decided,” you don't have a system — you have a liability.",
    payoff: "You stay the decision-maker.",
  },
  {
    question: "Is it still doing this right?",
    failure:
      "It worked on demo day. Nobody has checked since. You find out something's wrong from a client — not from your own reports.",
    payoff: "You hear about drift from your own reports first.",
  },
  {
    question: "What is it allowed to touch?",
    failure:
      "It has your email, your files, your accounts. What stops it from doing something it shouldn't — because of a bug, a bad instruction, or someone tricking it through a message?",
    payoff: "It only reaches what its job requires.",
  },
];

// The sticky track is TRACK_VH viewports tall; each beat owns one equal
// slice, the closing statement rides the remainder.
const TRACK_VH = 460;
const BEAT_SLICE = 0.2;
const CLOSE_THRESHOLD = 0.8;

function beatAt(index: number): Beat {
  const found = BEATS[index];
  if (found === undefined) {
    throw new Error(`reality: beat ${index} out of range`);
  }
  return found;
}

export function Reality(): React.ReactElement {
  const reduced = useReducedMotion();
  const trackRef = useRef<HTMLDivElement | null>(null);
  const { scrollYProgress } = useScroll({
    target: trackRef,
    offset: ["start start", "end end"],
  });
  const [beat, setBeat] = useState(0);
  const [typedBeat, setTypedBeat] = useState(-1);

  useMotionValueEvent(scrollYProgress, "change", (progress) => {
    if (progress >= CLOSE_THRESHOLD) {
      setBeat(BEATS.length);
      return;
    }
    const index = Math.min(Math.floor(progress / BEAT_SLICE), BEATS.length - 1);
    setBeat(index);
  });

  const current = beat < BEATS.length ? beatAt(beat) : null;

  if (reduced) {
    return <RealityStatic />;
  }

  return (
    <section id="reality" className="relative border-t border-zinc-800">
      <div ref={trackRef} style={{ height: `${TRACK_VH}vh` }}>
        <div className="sticky top-0 flex h-screen items-center overflow-hidden">
          <div className="mx-auto w-full max-w-4xl px-6">
            <p className="text-sm font-medium uppercase tracking-widest text-zinc-500">
              01 / The reality
            </p>
            {beat < BEATS.length && current ? (
              <BeatView
                key={beat}
                beat={current}
                onTyped={() => setTypedBeat(beat)}
                typed={typedBeat === beat}
              />
            ) : (
              <CloseView />
            )}
          </div>
          <BeatRail active={beat} />
        </div>
      </div>
    </section>
  );
}

function BeatView({
  beat,
  onTyped,
  typed,
}: {
  beat: Beat;
  onTyped: () => void;
  typed: boolean;
}): React.ReactElement {
  const questionRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const el = questionRef.current;
    if (!el) {
      return;
    }
    const typedInstance = new Typed(el, {
      strings: [beat.question],
      typeSpeed: 30,
      showCursor: true,
      cursorChar: "▍",
      onComplete: onTyped,
    });
    return () => {
      typedInstance.destroy();
    };
    // Retype on every beat change; onTyped identity is stable per render.
  }, [beat, onTyped]);

  return (
    <div className="pt-10">
      <p className="text-sm text-zinc-500">The question a demo was never built to answer:</p>
      <h2 className="mt-3 min-h-[2.5em] text-3xl font-bold tracking-tight sm:text-5xl">
        <span ref={questionRef} />
      </h2>
      <motion.p
        initial={{ opacity: 0, y: 12 }}
        animate={typed ? { opacity: 1, y: 0 } : {}}
        transition={{ duration: 0.5 }}
        className="mt-6 max-w-2xl text-lg leading-relaxed text-zinc-400"
      >
        {beat.failure}
      </motion.p>
      <motion.p
        initial={{ opacity: 0, y: 12 }}
        animate={typed ? { opacity: 1, y: 0 } : {}}
        transition={{ duration: 0.5, delay: 0.35 }}
        className="mt-6 text-xl font-semibold text-emerald-400 sm:text-2xl"
      >
        → {beat.payoff}
      </motion.p>
    </div>
  );
}

function CloseView(): React.ReactElement {
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.7 }}>
      <h2 className="max-w-3xl text-2xl font-bold leading-snug tracking-tight sm:text-4xl">
        Most AI projects don’t fail because the AI is weak.{" "}
        <span className="text-amber-400">They fail because nobody built the system around it.</span>
      </h2>
      <p className="mt-6 max-w-2xl text-lg text-zinc-400">
        That system is what we build — and we hold everything we deliver to the same four
        standards.{" "}
        <a href="#standards" className="text-amber-400 underline underline-offset-4 hover:text-amber-300">
          Here they are.
        </a>
      </p>
    </motion.div>
  );
}

function BeatRail({ active }: { active: number }): React.ReactElement {
  return (
    <div className="absolute right-6 top-1/2 hidden -translate-y-1/2 flex-col gap-3 md:flex">
      {BEATS.map((_, i) => (
        <span
          key={i}
          className={`h-2 w-2 rounded-full ${i === active ? "bg-amber-400" : "bg-zinc-700"}`}
        />
      ))}
    </div>
  );
}

function RealityStatic(): React.ReactElement {
  return (
    <section id="reality" className="border-t border-zinc-800 py-20">
      <div className="mx-auto max-w-4xl px-6">
        <p className="text-sm font-medium uppercase tracking-widest text-zinc-500">01 / The reality</p>
        <h2 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">
          The demo always works. Your business asks harder questions.
        </h2>
        <div className="mt-10 space-y-10">
          {BEATS.map((entry) => (
            <div key={entry.question}>
              <p className="text-2xl font-bold">“{entry.question}”</p>
              <p className="mt-3 text-zinc-400">{entry.failure}</p>
              <p className="mt-2 font-semibold text-emerald-400">→ {entry.payoff}</p>
            </div>
          ))}
        </div>
        <p className="mt-12 max-w-2xl text-lg text-zinc-300">
          Most AI projects don’t fail because the AI is weak. They fail because nobody built the
          system around it. That system is what we build.
        </p>
      </div>
    </section>
  );
}