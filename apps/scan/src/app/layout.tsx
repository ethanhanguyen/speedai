// The scan app layout. Settings (PostHog key) come from packages/config via the
// server — no process.env reads in app code (invariant 3). Client components
// receive the public key as props.
import type { Metadata } from "next";
import { loadSettings } from "@speedai/config";
import { Providers } from "./providers";
import "./globals.css";

// Everything here reads runtime settings (PostHog key) — never prerendered at
// build time, matching the console's posture. No DSN exists at build.
export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  return {
    title: "Ground Truth Review — Speed AI",
    description: "A structural scan of one workflow: hours, risk, defensibility, and a go/no-go frame. No uploads, no AI guessing — your answers, scored by a published rubric.",
  };
}

export default function RootLayout({ children }: { children: React.ReactNode }): React.ReactElement {
  const { settings } = loadSettings();
  return (
    <html lang="en">
      <body className="min-h-screen bg-stone-50 text-stone-900">
        <Providers posthogKey={settings.scan.posthogKey} posthogHost={settings.scan.posthogHost}>
          {children}
        </Providers>
      </body>
    </html>
  );
}
