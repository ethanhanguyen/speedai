// Funnel KPIs. Client-side events (scan_started, stage1_complete, stage2_complete,
// pilot_cta) go through posthog-js in Providers; server-side facts
// (doc_generated, doc_shared) go through posthog-node here. Both are no-ops
// when no key is configured — a deployment that skips analytics skips all of it,
// stated, not silent.
import { PostHog } from "posthog-node";
import type { ScanOnlySettings } from "@speedai/config";

type ServerScanEvent = "doc_generated" | "doc_shared";

let client: PostHog | null = null;

function posthog(settings: ScanOnlySettings): PostHog | null {
  if (settings.scan.posthogKey === undefined) {
    return null;
  }
  client ??= new PostHog(settings.scan.posthogKey, { host: settings.scan.posthogHost });
  return client;
}

export async function captureServerEvent(settings: ScanOnlySettings, distinctId: string, event: ServerScanEvent, props: Record<string, unknown>): Promise<void> {
  const ph = posthog(settings);
  if (ph === null) {
    return;
  }
  ph.capture({ distinctId, event, properties: props });
}

/** Flush pending captures on shutdown / after request-scoped sends. */
export async function flushAnalytics(): Promise<void> {
  if (client !== null) {
    await client.shutdown();
    client = null;
  }
}
