// S3-compatible driver (M4): AWS S3 or any S3-compatible object store (MinIO in
// the deploy stack). Credentials are env-only optional secrets injected by
// packages/config; the SDK client is injectable so tests run against a fake —
// no live object store in CI (zero external API calls).
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import type { ArtifactDriver } from "./driver.ts";

/** Minimal S3-client shape the driver needs — the real S3Client satisfies it. */
export interface S3ClientLike {
  send(command: PutObjectCommand | GetObjectCommand): Promise<{ Body?: { transformToByteArray(): Promise<Uint8Array> } }>;
}

export interface S3DriverOptions {
  client: S3ClientLike;
  bucket: string;
  /** Namespace prefix applied by the store on top of the workspace segment. */
  keyPrefix: string;
}

export function createS3Driver(options: S3DriverOptions): ArtifactDriver {
  return {
    async put(key, bytes) {
      await options.client.send(
        new PutObjectCommand({ Bucket: options.bucket, Key: `${options.keyPrefix}/${key}`, Body: bytes }),
      );
    },
    async get(key) {
      const result = await options.client.send(
        new GetObjectCommand({ Bucket: options.bucket, Key: `${options.keyPrefix}/${key}` }),
      );
      const body = result.Body;
      if (body === undefined) {
        throw new Error(`artifacts: s3 object <${key}> in bucket <${options.bucket}> has no body — the store is inconsistent`);
      }
      return body.transformToByteArray();
    },
  };
}

/** Build the real S3 client from settings-shaped options (production path). */
export function createS3Client(options: {
  region: string;
  endpoint?: string;
  forcePathStyle?: boolean;
  accessKeyId: string;
  secretAccessKey: string;
}): S3Client {
  return new S3Client({
    region: options.region,
    // exactOptionalPropertyTypes: pass optional knobs only when configured.
    ...(options.endpoint !== undefined ? { endpoint: options.endpoint } : {}),
    ...(options.forcePathStyle !== undefined ? { forcePathStyle: options.forcePathStyle } : {}),
    credentials: { accessKeyId: options.accessKeyId, secretAccessKey: options.secretAccessKey },
  });
}
