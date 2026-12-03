// Duration parsing for config window values ("24h", "6h", "30d", "90m", "45s").
// Window strings live in typed config (invariant 3); this is the single parser
// every consumer uses, so a duration is written and interpreted in exactly one
// vocabulary. Unsupported units fail loudly instead of defaulting silently.
const UNIT_MS: Record<string, number> = {
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
};

export function parseDurationMs(value: string): number {
  const match = /^(\d+)([smhd])$/.exec(value.trim());
  if (match === null || match[1] === undefined || match[2] === undefined) {
    throw new Error(`invalid duration "${value}" — expected <integer><s|m|h|d>, e.g. "24h" or "30d" (config values are typed, never guessed)`);
  }
  const amount = Number(match[1]);
  const unitMs = UNIT_MS[match[2]];
  if (unitMs === undefined) {
    throw new Error(`invalid duration unit in "${value}" — expected one of s, m, h, d`);
  }
  return amount * unitMs;
}
