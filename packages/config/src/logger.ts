// Structured logging helper (invariant 5 — NO SILENCE).
// The only sanctioned way to get a logger: every line carries workspaceId/taskId/runId
// bindings and secret-typed settings are redacted.
import pino from "pino";
import { SECRET_LOG_PATHS, type LogLevel } from "./schema.ts";

export interface LoggerBindings {
  workspaceId: string;
  taskId?: string;
  runId?: string;
}

export type Logger = pino.Logger;

export interface LoggerConfig {
  log: { level: LogLevel };
}

/** Build a logger with mandatory correlation bindings; secrets are always redacted. */
export function createLogger(config: LoggerConfig, bindings: LoggerBindings, destination?: pino.DestinationStream): Logger {
  const childBindings: Record<string, string> = { workspaceId: bindings.workspaceId };
  if (bindings.taskId !== undefined) {
    childBindings.taskId = bindings.taskId;
  }
  if (bindings.runId !== undefined) {
    childBindings.runId = bindings.runId;
  }
  const root = pino(
    {
      level: config.log.level,
      redact: { paths: [...SECRET_LOG_PATHS, ...SECRET_LOG_PATHS.map((p) => `*.${p}`)], censor: "[redacted]" },
    },
    destination,
  );
  return root.child(childBindings);
}
