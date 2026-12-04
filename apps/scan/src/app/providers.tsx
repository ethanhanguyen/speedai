"use client";

// PostHog funnel events — the client side of the KPI surface. No key → no-op
// (a deployment that skips analytics skips all of it; never a silent half).
import { PostHogProvider } from "posthog-js/react";
import { useEffect } from "react";
import posthog from "posthog-js";

type ClientScanEvent = "scan_started" | "stage1_complete" | "stage2_complete" | "pilot_cta";

export function captureClientEvent(event: ClientScanEvent, props: Record<string, unknown> = {}): void {
  if (typeof window !== "undefined" && posthog.__loaded) {
    posthog.capture(event, props);
  }
}

export function Providers({
  posthogKey,
  posthogHost,
  children,
}: {
  posthogKey: string | undefined;
  posthogHost: string;
  children: React.ReactNode;
}): React.ReactElement {
  useEffect(() => {
    if (posthogKey === undefined) {
      return;
    }
    posthog.init(posthogKey, { api_host: posthogHost, capture_pageview: false });
  }, [posthogKey, posthogHost]);

  if (posthogKey === undefined) {
    return <>{children}</>;
  }
  return <PostHogProvider client={posthog}>{children}</PostHogProvider>;
}