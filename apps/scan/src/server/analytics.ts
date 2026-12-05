// Funnel KPIs. Client-side events (scan_started, stage1_complete, stage2_complete,
// pilot_cta) go through posthog-js in Providers; server-side facts
// (doc_generated, doc_shared) go through posthog-node here. Both are no-ops
// when no key is configured — a deployment that skips analytics skips all of it,
// stated, not silent.
//
// Event-property contract (published in the ADR): server events carry derived,
// low-cardinality scores only — verdicts, band indices, counts. Consent-gated
// fields ship only when the client consented; free text never ships anywhere.
import { PostHog } from "posthog-node";
import { createLogger } from "@speedai/config";
import type { ScanOnlySettings } from "@speedai/config";

type ServerScanEvent = "doc_generated" | "doc_shared";

/** doc_generated — the minimal shape always ships; consent adds the score vector. */
export interface DocGeneratedProps {
  readonly workflows: number;
  /** consented score vector — absent unless the client consented. */
  readonly rubricVersion?: string;
  readonly verdict?: string;
  readonly fitBand?: number;
  readonly findings?: number;
  readonly workflowScores?: readonly { verdict: string; defTotal: number; findings: number }[];
}

/** doc_shared — the owner's review acknowledgment, as a count. */
export interface DocSharedProps {
  readonly delivered: boolean;
  readonly acknowledgedFindings: number;
}

let client: PostHog | null = null;

function posthog(settings: ScanOnlySettings): PostHog | null {
  if (settings.scan.posthogKey === undefined) {
    return null;
  }
  client ??= new PostHog(settings.scan.posthogKey, { host: settings.scan.posthogHost });
  return client;
}

export async function captureServerEvent(settings: ScanOnlySettings, distinctId: string, event: ServerScanEvent, props: DocGeneratedProps | DocSharedProps): Promise<void> {
  const ph = posthog(settings);
  if (ph === null) {
    return;
  }
  try {
    // The typed props are the contract; PostHog's capture takes a record.
    ph.capture({ distinctId, event, properties: props as unknown as Record<string, unknown> });
  } catch (err) {
    // Analytics must never take a request down and must never fail silently —
    // stated, logged, best-effort by design.
    createLogger(settings, { workspaceId: "scan" }).warn({ err, event }, "scan: analytics capture failed (stated, not silent)");
  }
}

/** Flush pending captures on shutdown / after request-scoped sends. */
export async function flushAnalytics(settings: ScanOnlySettings): Promise<void> {
  if (client === null) {
    return;
  }
  try {
    await client.shutdown();
  } catch (err) {
    createLogger(settings, { workspaceId: "scan" }).warn({ err }, "scan: analytics flush failed (stated, not silent)");
  } finally {
    client = null;
  }
}
