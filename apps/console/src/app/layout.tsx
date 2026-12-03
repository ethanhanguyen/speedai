// The console layout: white-label by default (invariant — no product branding).
// The app name and accent color come from typed settings (workspace-level theme
// override); nothing here is hardcoded.
import type { Metadata } from "next";
import { loadSettings } from "@speedai/config";
import { Providers } from "./providers";
import "./globals.css";

// Every console view is a live projection of the audit log — nothing here is a
// build-time static page, and settings (DSN via env) exist only at runtime.
export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  const { settings } = loadSettings();
  return { title: settings.console.theme.appName, description: "Owner console — live view of your agent's work" };
}

export default function RootLayout({ children }: { children: React.ReactNode }): React.ReactElement {
  const { settings } = loadSettings();
  return (
    <html lang="en">
      <body style={{ ["--theme-accent" as string]: settings.console.theme.primaryColor }} className="min-h-screen bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
