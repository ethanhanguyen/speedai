// Server context for the scan app: settings loaded once per process (invariant 3 —
// env reads live in packages/config only), plus the shared DB/token handles.
import { loadSettings, type Settings } from "@speedai/config";
import { openScanDb, type ScanDb } from "./db.ts";
import { TokenSigner } from "./token.ts";

interface ScanContext {
  readonly settings: Settings;
  readonly db: ScanDb;
  readonly tokens: TokenSigner;
}

let cached: ScanContext | null = null;

/** Process-wide context — Next route handlers call this on every request. */
export function scanContext(): ScanContext {
  cached ??= build();
  return cached;
}

function build(): ScanContext {
  const { settings } = loadSettings();
  const db = openScanDb(settings.db.url);
  return { settings, db, tokens: new TokenSigner(settings.scan.secret) };
}
