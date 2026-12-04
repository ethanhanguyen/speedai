// The scan app layout. Settings (PostHog key) come from packages/config via the
// server — no process.env reads in app code (invariant 3). Client components
// receive the public key as props. The stateless scan loads only its own
// settings section — no DSN exists in its deployment.
import type { Metadata } from "next";
import { loadScanSettings } from "@speedai/config";
import { Providers } from "./providers";
import "./globals.css";

// Everything here reads runtime settings — never prerendered at build time.
export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  return {
    title: "Ground Truth Review — Speed AI",
    description: "A structural scan of one workflow: hours, risk, defensibility, and a go/no-go frame. No uploads, no AI guessing, nothing stored — your answers, scored by a published rubric.",
  };
}

export default function RootLayout({ children }: { children: React.ReactNode }): React.ReactElement {
  const { settings } = loadScanSettings();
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
