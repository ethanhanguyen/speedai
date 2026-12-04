import { Reveal } from "./reveal";

// Section 04 — Your Move. The scan IS the receipt: measured before promised.
export function CallToAction(): React.ReactElement {
  return (
    <section id="start" className="border-t border-zinc-800 py-20 sm:py-28">
      <div className="mx-auto max-w-3xl px-6 text-center">
        <Reveal>
          <p className="text-sm font-medium uppercase tracking-widest text-zinc-500">04 / Your move</p>
          <h2 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">
            Find out where your business stands.
          </h2>
          <p className="mx-auto mt-5 max-w-2xl leading-relaxed text-zinc-400">
            The Ground Truth Review is how we work from the first conversation: we look at how
            your work actually flows, then hand you a map.
          </p>
          <ul className="mx-auto mt-8 max-w-2xl space-y-3 text-left text-zinc-300">
            <li>· Which of your processes are safe to automate now — and which aren’t, yet</li>
            <li>· Where the four standards would matter most in your business</li>
            <li>· What a production-ready version of your workflow looks like — and what stays human</li>
          </ul>
          <p className="mx-auto mt-8 max-w-2xl text-sm text-zinc-500">
            Written like everything else we produce: methodology shown, exclusions stated,
            nothing promised that wasn’t measured.
          </p>
          <a
            href="https://app.speedaitech.com/scan"
            className="mt-10 inline-block rounded-lg bg-amber-400 px-8 py-3.5 text-sm font-semibold text-zinc-950 hover:bg-amber-300"
          >
            Get Your Free Ground Truth Review
          </a>
          <p className="mt-4 text-sm text-zinc-500">
            You keep the map either way. That’s the point of measuring before promising.
          </p>
        </Reveal>
      </div>
    </section>
  );
}