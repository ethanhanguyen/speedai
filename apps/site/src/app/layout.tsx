// The marketing site layout — the one app where Speed AI branding is correct
// (the console is white-label; the site sells the product).
import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "Speed AI — the agent operations platform",
  description:
    "Everything an agent app needs after the agent works: durable runs, audit, approval, quality monitoring, cost control. MIT, self-hosted, one command.",
};

function Header(): React.ReactElement {
  return (
    <header className="border-b border-zinc-200 dark:border-zinc-800">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
        <Link href="/" className="font-semibold tracking-tight">
          Speed&nbsp;AI
        </Link>
        <nav className="flex items-center gap-6 text-sm">
          <Link href="/docs" className="hover:underline">
            Docs
          </Link>
          <Link href="/changelog" className="hover:underline">
            Changelog
          </Link>
          <a
            href="https://github.com/ethanhanguyen/speedai"
            className="rounded-md border border-zinc-300 px-3 py-1.5 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
          >
            GitHub
          </a>
        </nav>
      </div>
    </header>
  );
}

export default function RootLayout({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <html lang="en">
      <body className="min-h-screen bg-white text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
        <Header />
        <main>{children}</main>
        <footer className="border-t border-zinc-200 py-8 text-center text-sm text-zinc-500 dark:border-zinc-800">
          MIT licensed · built in public ·{" "}
          <a href="https://github.com/ethanhanguyen/speedai" className="hover:underline">
            read the code
          </a>
        </footer>
      </body>
    </html>
  );
}
