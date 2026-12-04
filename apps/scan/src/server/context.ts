// Server context for the stateless scan: settings loaded once per process
// (invariant 3 — env reads live in packages/config only), the token codec, and
// the boot-time guard on the signing key. No database exists — nothing here
// holds state beyond process lifetime.
import { loadScanSettings, type ScanOnlySettings } from "@speedai/config";
import { TokenCodec } from "./token.ts";

export interface ScanContext {
  readonly settings: ScanOnlySettings;
  readonly tokens: TokenCodec;
}

let cached: ScanContext | null = null;

/** Process-wide context — Next route handlers call this on every request. */
export function scanContext(): ScanContext {
  cached ??= build();
  return cached;
}

function build(): ScanContext {
  const { settings } = loadScanSettings();
  if (settings.scan.secret === undefined) {
    throw new Error(
      "scan: SPEEDAI_SCAN_SECRET is not set — resume/report tokens must survive process and worker restarts, which requires a stable signing key. Set it in the environment (secrets never live in config files).",
    );
  }
  return { settings, tokens: new TokenCodec(settings.scan.secret) };
}
