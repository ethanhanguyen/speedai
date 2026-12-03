// Content-addressed artifact store (M4). Bytes are keyed by their SHA-256 hash
// under a workspace namespace; every put/get emits the artifact.stored audit
// event the registry already declares (packages/artifacts is the registered
// producer). Storing is deterministic: the same bytes under the same workspace
// land on the same key and emit one event per put (idempotent by content).
import { createHash } from "node:crypto";
import type { AuditEventInput } from "@speedai/audit";
import { emitEvent } from "@speedai/runtime";
import type { Logger } from "@speedai/config";
import type { Sql } from "postgres";
import type { ArtifactDriver } from "./driver.ts";
import { driverKey } from "./driver.ts";

/** Input binding for one task's artifact operations — the audit event context. */
export interface ArtifactBindings {
  workspaceId: string;
  taskId?: string | undefined;
  runId?: string | undefined;
}

export interface StoredArtifact {
  /** Content-addressed id — equal to the SHA-256 hex digest. */
  artifactId: string;
  /** Prefixed digest form carried in audit events. */
  contentHash: string;
  contentType: string;
  bytes: number;
}

export interface ArtifactStore {
  put(input: { bindings: ArtifactBindings; contentType: string; bytes: Uint8Array }): Promise<StoredArtifact>;
  get(input: { workspaceId: string; contentHash: string }): Promise<Uint8Array>;
}

export interface ArtifactStoreOptions {
  sql: Sql;
  driver: ArtifactDriver;
  /** Audit insert batch size (settings.audit.insertBatchSize via knobs). */
  batchSize: number;
  /** Upload cap (settings.artifacts.maxUploadBytes) — enforced at put, fail loud. */
  maxUploadBytes: number;
  log: Logger;
}

/** Digest prefix carried in artifact content hashes — names the hash algorithm. */
const HASH_ALGORITHM = "sha256";

export function createArtifactStore(options: ArtifactStoreOptions): ArtifactStore {
  return {
    async put({ bindings, contentType, bytes }) {
      if (bytes.byteLength > options.maxUploadBytes) {
        throw new Error(
          `artifacts: upload of ${String(bytes.byteLength)} bytes exceeds the configured cap (settings.artifacts.maxUploadBytes = ${String(options.maxUploadBytes)})`,
        );
      }
      const digest = createHash(HASH_ALGORITHM).update(bytes).digest("hex");
      const key = driverKey(bindings.workspaceId, digest);
      await options.driver.put(key, bytes);
      const stored: StoredArtifact = {
        artifactId: digest,
        contentHash: `${HASH_ALGORITHM}:${digest}`,
        contentType,
        bytes: bytes.byteLength,
      };
      const event: AuditEventInput = {
        type: "artifact.stored",
        workspaceId: bindings.workspaceId,
        ...(bindings.taskId !== undefined ? { taskId: bindings.taskId } : {}),
        ...(bindings.runId !== undefined ? { runId: bindings.runId } : {}),
        payload: {
          // The registry's artifact.stored payload carries artifactId + contentHash
          // + contentType + bytes; the storage key (workspace + digest) is derivable
          // from the pair, so no extra column or field is added.
          artifactId: stored.artifactId,
          contentHash: stored.contentHash,
          contentType: stored.contentType,
          bytes: stored.bytes,
        },
      };
      await emitEvent(options.sql, options.batchSize, options.log, event);
      options.log.info(
        { artifactId: stored.artifactId, contentType, bytes: stored.bytes, taskId: bindings.taskId },
        "artifact stored",
      );
      return stored;
    },
    async get({ workspaceId, contentHash }) {
      const [algorithm, ...rest] = contentHash.split(":");
      const digest = rest.join(":");
      if (algorithm !== HASH_ALGORITHM || digest.length === 0) {
        throw new Error(`artifacts: content hash "${contentHash}" is not a ${HASH_ALGORITHM} reference — refusing to resolve it`);
      }
      // Workspace namespace is enforced here: a caller can only resolve hashes
      // inside its own prefix (adversarial isolation tests cover escape attempts).
      const key = driverKey(workspaceId, digest);
      const bytes = await options.driver.get(key);
      const actual = createHash(HASH_ALGORITHM).update(bytes).digest("hex");
      if (actual !== digest) {
        throw new Error(
          `artifacts: content at "${key}" hashes to ${actual}, expected ${digest} — the store is corrupted or the reference is stale`,
        );
      }
      return bytes;
    },
  };
}
