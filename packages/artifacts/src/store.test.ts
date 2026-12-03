// Artifact store tests (M4): content-addressed roundtrip, workspace namespacing
// (adversarial: one workspace cannot resolve another's bytes), upload-cap
// enforcement, and the artifact.stored audit event emitted per put.
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readEvents } from "@speedai/audit";
import { createAuditTestDb, type AuditTestDb } from "@speedai/audit/testing";
import { createLogger, loadSettings } from "@speedai/config";
import { createLocalDriver } from "./local.ts";
import { createS3Driver, type S3ClientLike } from "./s3.ts";
import { createArtifactStore, driverKey } from "./index.ts";

let db: AuditTestDb;
let rootDir: string;
let log: ReturnType<typeof createLogger>;

const WORKSPACE_A = "ws-a";
const WORKSPACE_B = "ws-b";
const CONTENT = new TextEncoder().encode("receipt image bytes v1");
const CONTENT_TYPE = "image/png";

function settings() {
  return loadSettings({ env: { SPEEDAI_DATABASE_URL: db.appUrl, SPEEDAI_DBOS_SYSTEM_URL: db.appUrl } }).settings;
}

async function events(workspaceId: string) {
  return (await readEvents(db.appSql, { workspaceId, limit: 1_000 })).events;
}

function storeFor(driver: ReturnType<typeof createLocalDriver>) {
  const loaded = settings();
  return createArtifactStore({ sql: db.appSql, driver, batchSize: loaded.audit.insertBatchSize, maxUploadBytes: loaded.artifacts.maxUploadBytes, log });
}

beforeAll(async () => {
  db = await createAuditTestDb();
  rootDir = await mkdtemp(join(tmpdir(), "artifacts-"));
  log = createLogger(settings(), { workspaceId: "artifacts-test" });
}, 60_000);

afterAll(async () => {
  await db?.stop();
  await rm(rootDir, { recursive: true, force: true });
}, 60_000);

describe("artifact store", () => {
  it("roundtrips bytes content-addressed: same content → same key, get verifies the hash", async () => {
    const store = storeFor(createLocalDriver({ rootDir }));
    const first = await store.put({ bindings: { workspaceId: WORKSPACE_A }, contentType: CONTENT_TYPE, bytes: CONTENT });
    const second = await store.put({ bindings: { workspaceId: WORKSPACE_A }, contentType: CONTENT_TYPE, bytes: CONTENT });
    expect(second.artifactId).toBe(first.artifactId);

    const roundtripped = await store.get({ workspaceId: WORKSPACE_A, contentHash: first.contentHash });
    expect(roundtripped).toEqual(CONTENT);
    expect(first.contentHash).toBe(`sha256:${createHash("sha256").update(CONTENT).digest("hex")}`);
  });

  it("emits one artifact.stored event per put with hash + type + size", async () => {
    const store = storeFor(createLocalDriver({ rootDir }));
    await store.put({ bindings: { workspaceId: WORKSPACE_A, taskId: "task-1", runId: "run-1" }, contentType: CONTENT_TYPE, bytes: CONTENT });
    const stored = (await events(WORKSPACE_A)).filter((event) => event.type === "artifact.stored");
    expect(stored.length).toBeGreaterThanOrEqual(1);
    const last = stored.at(-1);
    expect(last?.payload).toMatchObject({ contentType: CONTENT_TYPE, bytes: CONTENT.byteLength });
    expect(String((last?.payload as { contentHash?: string }).contentHash)).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(last?.taskId).toBe("task-1");
  });

  it("namespaces by workspace: workspace B cannot resolve workspace A's artifact", async () => {
    const store = storeFor(createLocalDriver({ rootDir }));
    const stored = await store.put({ bindings: { workspaceId: WORKSPACE_A }, contentType: CONTENT_TYPE, bytes: CONTENT });
    await expect(store.get({ workspaceId: WORKSPACE_B, contentHash: stored.contentHash })).rejects.toThrow(/no such file|ENOENT|corrupted/i);
  });

  it("rejects oversized uploads loudly, naming the configured cap", async () => {
    const loaded = settings();
    const store = createArtifactStore({
      sql: db.appSql,
      driver: createLocalDriver({ rootDir }),
      batchSize: loaded.audit.insertBatchSize,
      maxUploadBytes: 8,
      log,
    });
    await expect(store.put({ bindings: { workspaceId: WORKSPACE_A }, contentType: CONTENT_TYPE, bytes: CONTENT })).rejects.toThrow(/maxUploadBytes/);
  });

  it("driverKey rejects path-escape segments", () => {
    expect(() => driverKey("ws", "..%2F..")).not.toThrow();
    expect(() => driverKey("ws", "..")).toThrow(/invalid key segment/);
    expect(() => driverKey("ws", "a/b")).toThrow(/invalid key segment/);
    expect(() => driverKey("", "hash")).toThrow(/invalid key segment/);
  });
});

describe("s3 driver (fake client — no live object store in CI)", () => {
  it("puts and gets through the client with the configured prefix", async () => {
    const puts: { key: string; body: Uint8Array }[] = [];
    const objects = new Map<string, Uint8Array>();
    const client: S3ClientLike = {
      send: async (command) => {
        const input = (command as unknown as { input: { Key?: string; Body?: Uint8Array } }).input;
        if (input.Key !== undefined) {
          const key = input.Key;
          if (input.Body !== undefined) {
            const body = input.Body;
            puts.push({ key, body });
            objects.set(key, body);
            return {};
          }
          const body = objects.get(key);
          if (body === undefined) {
            throw new Error(`NoSuchKey: ${key}`);
          }
          return { Body: { transformToByteArray: async () => body } };
        }
        throw new Error("unexpected command");
      },
    };
    const driver = createS3Driver({ client, bucket: "artifacts-bucket", keyPrefix: "speedai" });
    const key = driverKey(WORKSPACE_A, "deadbeef");
    await driver.put(key, CONTENT);
    expect(puts[0]?.key).toBe(`speedai/${key}`);
    const roundtripped = await driver.get(key);
    expect(roundtripped).toEqual(CONTENT);
    await expect(driver.get(driverKey(WORKSPACE_B, "missing"))).rejects.toThrow(/NoSuchKey/);
  });
});
