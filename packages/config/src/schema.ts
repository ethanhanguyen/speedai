// Typed settings for the whole SDK. Invariant 3: every threshold lives here —
// nothing numeric or environment-specific may appear inline in domain code.
//
// Precedence chain (lowest → highest):
//   package defaults → env (secrets/DSNs ONLY) → workspace override → workflow override
// Secrets may never appear in override layers; enforced by OverridesSchema rejecting
// any `db` section, plus a dedicated check in loadSettings with an actionable error.
import { z } from "zod";

export const LOG_LEVELS = ["trace", "debug", "info", "warn", "error", "fatal"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export const DbSettingsSchema = z.object({
  // Postgres DSN. Env-only by policy (secrets/DSNs); see SECRET_ENV below.
  url: z.string().min(1),
});

// Field validators without defaults — reused by both the full settings schema
// (which applies package defaults) and the override schema (which must NOT apply
// defaults: a patch may only contain explicitly-set keys).
const LogFields = { level: z.enum(LOG_LEVELS) };
const AuditFields = {
  insertBatchSize: z.number().int().min(1),
  replayPageSize: z.number().int().min(1),
  exportChunkSize: z.number().int().min(1),
};

export const LogSettingsSchema = z.object({ ...LogFields, level: LogFields.level.default("info") });

export const AuditSettingsSchema = z.object({
  ...AuditFields,
  insertBatchSize: AuditFields.insertBatchSize.default(100),
  replayPageSize: AuditFields.replayPageSize.default(500),
  exportChunkSize: AuditFields.exportChunkSize.default(1000),
});

export const SettingsSchema = z.object({
  db: DbSettingsSchema,
  log: LogSettingsSchema,
  audit: AuditSettingsSchema,
});
export type Settings = z.infer<typeof SettingsSchema>;

// Override layers carry tuning values only — never secrets/DSNs, and only
// explicitly-set keys (no zod defaults leaking in). strictObject makes a stray
// `db` key a validation error, not a silent ignore.
export const OverridesSchema = z.strictObject({
  log: z.object(LogFields).partial().optional(),
  audit: z.object(AuditFields).partial().optional(),
});
export type SettingsOverrides = z.infer<typeof OverridesSchema>;

/**
 * Secret → env var mapping. The ONLY sanctioned env surface in the SDK:
 * packages/config reads these; nothing else may touch process.env.
 */
export const SECRET_ENV = {
  "db.url": "SPEEDAI_DATABASE_URL",
} as const satisfies Record<string, string>;
export type SecretPath = keyof typeof SECRET_ENV;

/** Paths of secret settings, used by the logger to redact them from output. */
export const SECRET_LOG_PATHS: readonly string[] = Object.keys(SECRET_ENV);

/** A change applied by an override layer, for audit/observability (config.changed). */
export interface ConfigChange {
  path: string;
  layer: "workspace" | "workflow";
}

export interface LoadedSettings {
  settings: Settings;
  changes: ConfigChange[];
}
