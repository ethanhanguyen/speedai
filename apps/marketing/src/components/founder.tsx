import { Reveal } from "./reveal";

const LINKEDIN = "https://linkedin.com/in/hoanganh-nguyen";
const MEDIUM = "https://medium.com/@ethanhanguyen";
const REPO = "https://github.com/ethanhanguyen/speedai";

// The founder band — slim, static, no effects beyond a soft reveal. Career
// facts only: verifiable records (employers, degree, patents), no
// performance figures, per the site's claims rule.
export function Founder(): React.ReactElement {
  return (
    <section id="about" className="border-t border-zinc-800 py-20">
      <div className="mx-auto max-w-6xl px-6">
        <Reveal>
          <div className="mx-auto max-w-3xl">
            <p className="text-sm font-medium uppercase tracking-widest text-zinc-500">
              The person behind the standards
            </p>
            <h2 className="mt-3 text-2xl font-bold tracking-tight sm:text-3xl">
              Speed AI is run by Hoang Anh (Ethan) Nguyen, Ph.D.
            </h2>
            <div className="mt-6 space-y-4 leading-relaxed text-zinc-400">
              <p>
                Before this company, Ethan spent close to a decade building perception systems
                for machines that aren’t allowed to fail — autonomous-driving programs at{" "}
                <span className="text-zinc-200">Lucid Motors</span>,{" "}
                <span className="text-zinc-200">Aeva</span>, and{" "}
                <span className="text-zinc-200">Airspace Systems</span>, after a doctorate in
                computer vision at <span className="text-zinc-200">Université de Montréal</span>{" "}
                and work that led to two US patents in vision-based flight control and
                situational awareness.
              </p>
              <p>
                Autonomous vehicles teach one lesson above everything else:{" "}
                <span className="text-zinc-200">
                  a demo means nothing if the system can’t be trusted when it matters.
                </span>{" "}
                Every decision logged. Every critical action gated by a human. Quality measured
                continuously, not assumed. The system acting only inside its envelope — because
                outside it, the cost isn’t a bad email.
              </p>
              <p>
                That standard doesn’t come from the AI industry. It comes from safety
                engineering. Speed AI applies it to your business.
              </p>
              <p>
                Since 2023, Ethan has shipped production AI systems for legal and
                professional-services clients — and publishes the operations layer behind those
                builds as open source, so the standard is inspectable, not just claimed.
              </p>
            </div>
            <div className="mt-6 flex gap-5 text-sm">
              <a
                href={LINKEDIN}
                target="_blank"
                rel="noopener noreferrer"
                className="text-amber-400 underline underline-offset-4 hover:text-amber-300"
              >
                LinkedIn
              </a>
              <a
                href={MEDIUM}
                target="_blank"
                rel="noopener noreferrer"
                className="text-amber-400 underline underline-offset-4 hover:text-amber-300"
              >
                Medium — I write what shipped
              </a>
              <a
                href={REPO}
                target="_blank"
                rel="noopener noreferrer"
                className="text-amber-400 underline underline-offset-4 hover:text-amber-300"
              >
                The open-source operations layer
              </a>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}