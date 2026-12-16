// The services site layout — speedaitech.com (the SMB-facing business).
// Dark, industrial "safety engineering" brand: the founder built perception
// systems for autonomous vehicles; the site's whole language descends from
// that standard (audited, approved, measured, secured).
import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

const REPO = "https://github.com/ethanhanguyen/speedai";
const MEDIUM = "https://medium.com/@ethanhanguyen";
const ACADEMY = "https://academy.speedaitech.com";
const CONTACT_EMAIL = "hoang@speedaitech.com";

export const metadata: Metadata = {
  title: "Speed AI — production-ready AI, not demos",
  description:
    "Anyone can build an AI demo. We make it production-ready: every action visible, nothing acts without your approval, quality watched over time, access fenced in by design.",
};

function Header(): React.ReactElement {
  return (
    <header className="sticky top-0 z-50 border-b border-zinc-800 bg-zinc-950/85 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-3.5">
        <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
          <svg viewBox="0 0 32 32" className="h-6 w-6" aria-hidden="true">
            <rect x="2" y="2" width="28" height="28" rx="7" fill="none" stroke="#fbbf24" strokeWidth="2" />
            <path
              d="M9 20.5c1.4 1.6 3.4 2.5 5.6 2.5 3 0 5-1.5 5-3.8 0-2-1.3-3.2-4.4-3.9-2.4-.5-3.2-1-3.2-2 0-1 .9-1.8 2.6-1.8 1.7 0 3.2.7 4.4 1.9l1.9-2.2C19.5 9.7 17.6 9 15.6 9c-3 0-5 1.6-5 3.9 0 2.2 1.5 3.3 4.5 4 2.3.5 3.1 1 3.1 2 0 1-1 1.7-2.7 1.7-1.9 0-3.6-.8-5-2.2L9 20.5z"
              fill="#fbbf24"
            />
          </svg>
          Speed&nbsp;AI
        </Link>
        <nav className="hidden items-center gap-6 text-sm text-zinc-400 md:flex">
          <a href="#reality" className="hover:text-zinc-100">The gap</a>
          <a href="#standards" className="hover:text-zinc-100">Our standards</a>
          <a href="#proof" className="hover:text-zinc-100">Proof</a>
          <a href="#about" className="hover:text-zinc-100">About</a>
          <a href={ACADEMY} target="_blank" rel="noopener noreferrer" className="hover:text-zinc-100">Academy</a>
          <a
            href={MEDIUM}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1.5 rounded-md border border-zinc-700 px-3 py-1.5 text-zinc-200 hover:border-zinc-500"
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4 fill-current" aria-hidden="true">
              <path d="M13.54 12a6.8 6.8 0 0 1-6.77 6.82A6.8 6.8 0 0 1 0 12a6.8 6.8 0 0 1 6.77-6.82A6.8 6.8 0 0 1 13.54 12Zm7.42 0c0 3.54-1.51 6.42-3.38 6.42-1.87 0-3.39-2.88-3.39-6.42s1.52-6.42 3.39-6.42 3.38 2.88 3.38 6.42M24 12c0 3.17-.53 5.75-1.19 5.75-.66 0-1.19-2.58-1.19-5.75s.53-5.75 1.19-5.75S24 8.83 24 12Z" />
            </svg>
            Medium
          </a>
          <a
            href={REPO}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1.5 rounded-md border border-zinc-700 px-3 py-1.5 text-zinc-200 hover:border-zinc-500"
          >
            <svg viewBox="0 0 16 16" className="h-4 w-4 fill-current" aria-hidden="true">
              <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
            </svg>
            GitHub
          </a>
        </nav>
        <a
          href="https://app.speedaitech.com/scan"
          className="rounded-lg bg-amber-400 px-4 py-2 text-sm font-semibold text-zinc-950 hover:bg-amber-300"
        >
          Free Ground Truth Review
        </a>
      </div>
    </header>
  );
}

export default function RootLayout({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <html lang="en">
      <body className="min-h-screen">
        {/* AdSense root-domain verification + loader — no ad slots served yet. */}
        <script
          async
          src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-4644024165685096"
          crossOrigin="anonymous"
        />
        <Header />
        <main>{children}</main>
        <SiteFooter />
      </body>
    </html>
  );
}

function SiteFooter(): React.ReactElement {
  return (
    <footer className="border-t border-zinc-800">
      <div className="mx-auto max-w-6xl px-6 py-14">
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-6">
          <p className="text-sm font-semibold text-zinc-100">How we make claims</p>
          <p className="mt-2 max-w-3xl text-sm leading-relaxed text-zinc-400">
            No performance figures appear on this site. Every engagement starts with measurement,
            and your results are stated against your own baseline, in writing, or not stated at all.
            When we have measured client results to publish, they will appear here — with their
            sources. The engineering standards behind this page are open source (MIT): every claim
            about how these systems work traces to code you can inspect and test.
          </p>
          <a
            href="https://github.com/ethanhanguyen/speedai/blob/main/docs/launch/claims.md"
            target="_blank"
            rel="noopener noreferrer"
            className="mt-3 inline-block text-sm font-medium text-amber-400 underline underline-offset-4 hover:text-amber-300"
          >
            Read the claim trace →
          </a>
        </div>
        <div className="mt-10 grid gap-8 text-sm sm:grid-cols-3">
          <div>
            <p className="font-semibold text-zinc-200">Explore</p>
            <ul className="mt-3 space-y-2 text-zinc-400">
              <li><a href="#reality" className="hover:text-zinc-100">The gap</a></li>
              <li><a href="#standards" className="hover:text-zinc-100">Our standards</a></li>
              <li><a href="#proof" className="hover:text-zinc-100">Proof</a></li>
              <li><a href="#about" className="hover:text-zinc-100">About</a></li>
              <li><a href={ACADEMY} target="_blank" rel="noopener noreferrer" className="hover:text-zinc-100">Academy</a></li>
            </ul>
            <p className="mt-4 text-xs leading-relaxed text-zinc-500">
              Short, verified courses that get your team ready for the AI era —
              the people half of readiness; we do the systems half.
            </p>
          </div>
          <div>
            <p className="font-semibold text-zinc-200">Open source</p>
            <ul className="mt-3 space-y-2 text-zinc-400">
              <li>
                <a href={REPO} target="_blank" rel="noopener noreferrer" className="hover:text-zinc-100">
                  The agent operations layer
                </a>
              </li>
              <li>
                <a
                  href={`${REPO}/blob/main/docs/standards.md`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-zinc-100"
                >
                  The four standards, as checklists
                </a>
              </li>
              <li>
                <a href={`${REPO}/blob/main/LICENSE`} target="_blank" rel="noopener noreferrer" className="hover:text-zinc-100">
                  MIT License
                </a>
              </li>
            </ul>
            <p className="mt-4 text-xs leading-relaxed text-zinc-500">
              Agency or consultancy building for clients? The ops layer is yours to build on —
              workflow packs, multi-tenant workspaces, white-label console.
            </p>
          </div>
          <div>
            <p className="font-semibold text-zinc-200">Contact</p>
            <ul className="mt-3 space-y-2 text-zinc-400">
              <li>
                <a href={`mailto:${CONTACT_EMAIL}`} className="hover:text-zinc-100">
                  {CONTACT_EMAIL}
                </a>
              </li>
              <li>We reply within one business day.</li>
            </ul>
          </div>
        </div>
        <p className="mt-10 text-xs text-zinc-600">© Speed AI, LLC. All rights reserved.</p>
      </div>
    </footer>
  );
}
