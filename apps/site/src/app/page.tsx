// The landing page. The two skins share one content structure, not two pages:
// dev quickstart above the fold (the builder reads code immediately), buyer
// evidence below (the owner reads outcomes). Every number on this page is an
// output of a command in this repo — the claim trace lives in
// docs/launch/claims.md and the receipts are linked inline.
import Link from "next/link";

const REPO = "https://github.com/ethanhanguyen/speedai";

const QUICKSTART = [
  "git clone https://github.com/ethanhanguyen/speedai.git && cd speedai",
  "pnpm install",
  "pnpm dev:console             # embedded Postgres + inbox app + console",
  "open http://localhost:3100   # the owner console, live — no Docker needed",
];

// Each claim cites the command (or committed doc) that produced it — the
// number is the receipt, the link is where to re-run it.
const EVIDENCE: ReadonlyArray<{ value: string; claim: string; receipt: string }> = [
  {
    value: "100.0%",
    claim: "accuracy on the 80-scenario deal-flow harness",
    receipt: "pnpm harness:dealflow · workflows/dealflow",
  },
  {
    value: "5×",
    claim: "SIGKILL-the-worker restart tests, zero flakes",
    receipt: "pnpm test · packages/runtime kill/resume gate",
  },
  {
    value: "$0.00",
    claim: "CI cost — every harness runs on a mock model",
    receipt: "pnpm harness:contracts · .github/workflows/ci.yml",
  },
  {
    value: "~30 s",
    claim: "clean clone → live owner console (embedded Postgres, no Docker)",
    receipt: "pnpm dev:console · docs/deploy.md",
  },
  {
    value: "368 s",
    claim: "to customize and ship a workflow pack from scratch",
    receipt: "docs/pack-author-tutorial.md · M5c timed run",
  },
];

const OWNER_QUESTIONS: ReadonlyArray<{ question: string; answer: string }> = [
  { question: "Is it actually processing my inbox right now?", answer: "Queue, run history, and live progress — as projections of the audit log, not a separate dashboard state." },
  { question: "What did it do today? What's stuck?", answer: "Simple mode: one screen in business language. No jargon reaches the owner role." },
  { question: "Why did it send that email?", answer: "Every input, decision, and tool call is in an append-only audit log — replayable step by step." },
  { question: "Nothing leaves without my sign-off.", answer: "Approvals arrive by email or Slack. Approve from the message; the decision is audited with attribution." },
  { question: "Is it getting things right this month?", answer: "Sampled scoring of live runs, drift alerts, and a quality number the owner can read." },
  { question: "What did this cost in October?", answer: "Per-workspace budgets and spend rollups from priced model calls." },
];

function Terminal(): React.ReactElement {
  return (
    <div className="overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900 text-left shadow-lg">
      <div className="flex items-center gap-1.5 border-b border-zinc-800 px-4 py-2.5">
        <span className="h-3 w-3 rounded-full bg-zinc-700" />
        <span className="h-3 w-3 rounded-full bg-zinc-700" />
        <span className="h-3 w-3 rounded-full bg-zinc-700" />
        <span className="ml-3 text-xs text-zinc-500">terminal</span>
      </div>
      <pre className="overflow-x-auto p-4 text-[13px] leading-6 text-zinc-100">
        {QUICKSTART.map((line) => (
          <div key={line} className="whitespace-pre">
            <span className="select-none text-zinc-500">$ </span>
            {line}
          </div>
        ))}
      </pre>
    </div>
  );
}

export default function Landing(): React.ReactElement {
  return (
    <div className="mx-auto max-w-6xl px-6">
      {/* ——— Builder skin (above the fold) ——— */}
      <section className="py-16">
        <p className="mb-3 text-sm font-medium uppercase tracking-widest text-zinc-500">
          The agent operations platform
        </p>
        <h1 className="max-w-3xl text-4xl font-bold tracking-tight sm:text-5xl">
          The 80% of every agent project, written once.
        </h1>
        <p className="mt-4 max-w-2xl text-lg text-zinc-600 dark:text-zinc-400">
          Frameworks give you the loop. Your client gives you a deadline. Between them sits the
          part every builder rewrites badly on every project: durable runs, audit, approvals,
          quality monitoring, cost control. Speed AI is that 80% — MIT, self-hosted, TypeScript.
        </p>
        <div className="mt-8 grid gap-8 lg:grid-cols-[1fr_1.2fr]">
          <div className="flex flex-col justify-center gap-4">
            <div className="flex flex-wrap gap-3">
              <a
                href={REPO}
                className="rounded-lg bg-zinc-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-zinc-700 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-300"
              >
                Star on GitHub
              </a>
              <Link
                href="/docs"
                className="rounded-lg border border-zinc-300 px-5 py-2.5 text-sm font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
              >
                Read the docs
              </Link>
            </div>
            <ul className="space-y-2 text-sm text-zinc-600 dark:text-zinc-400">
              <li>· One command to a live demo: <code className="rounded bg-zinc-100 px-1.5 py-0.5 dark:bg-zinc-800">pnpm dev:console</code> — no Docker needed</li>
              <li>· The <Link href="/docs/authoring-a-workflow" className="underline">inbox reference app</Link> is the proof — a complete deployable agent app on the SDK</li>
              <li>· Workflow packs (deal-flow, contracts) ship with their own quality harnesses</li>
            </ul>
          </div>
          <Terminal />
        </div>
      </section>

      {/* ——— Buyer skin (below the fold) ——— */}
      <section className="border-t border-zinc-200 py-16 dark:border-zinc-800">
        <h2 className="text-2xl font-bold tracking-tight">The questions your client actually asks</h2>
        <p className="mt-2 text-zinc-600 dark:text-zinc-400">
          The owner console answers them in business language. The audit log backs every answer.
        </p>
        <div className="mt-8 grid gap-4 sm:grid-cols-2">
          {OWNER_QUESTIONS.map((entry) => (
            <div key={entry.question} className="rounded-xl border border-zinc-200 p-5 dark:border-zinc-800">
              <p className="font-medium">“{entry.question}”</p>
              <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">{entry.answer}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="border-t border-zinc-200 py-16 dark:border-zinc-800">
        <h2 className="text-2xl font-bold tracking-tight">Numbers, with receipts</h2>
        <p className="mt-2 text-zinc-600 dark:text-zinc-400">
          Every number below is produced by a command in the repo. Run it yourself — that is the
          point.
        </p>
        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {EVIDENCE.map((item) => (
            <div key={item.value} className="rounded-xl border border-zinc-200 p-5 dark:border-zinc-800">
              <p className="text-3xl font-bold tracking-tight">{item.value}</p>
              <p className="mt-2 text-sm">{item.claim}</p>
              <p className="mt-2 text-xs text-zinc-500">{item.receipt}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="border-t border-zinc-200 py-16 dark:border-zinc-800">
        <h2 className="text-2xl font-bold tracking-tight">Honest limitations</h2>
        <ul className="mt-4 max-w-3xl space-y-2 text-zinc-600 dark:text-zinc-400">
          <li>· Harness scenarios are <strong>synthetic and seeded</strong> — deterministic, disclosed, and re-runnable. They are not live client data.</li>
          <li>· Self-host scope: one deployment, many workspaces. No hosted SaaS — you own the keys, which is the point.</li>
          <li>· CI runs the mock model; the real-model path is exercised in dev, not in CI.</li>
        </ul>
      </section>
    </div>
  );
}
