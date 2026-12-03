// Artifact storage drivers (M4): the seam between the content-addressed store
// and where bytes actually live. One interface, two implementations — local
// filesystem and S3-compatible object storage (MinIO in the deploy stack).
// Keys are workspace-namespaced: the store never asks a driver for a key
// outside its workspace prefix (multi-workspace isolation, adversarially tested).
export interface ArtifactDriver {
  /** Persist bytes under an opaque key. Re-putting the same key must be idempotent. */
  put(key: string, bytes: Uint8Array): Promise<void>;
  /** Read bytes back; a missing key fails loudly (never a silent empty). */
  get(key: string): Promise<Uint8Array>;
}

/** Join driver key segments without letting any segment escape via ".." or absolute paths. */
export function driverKey(...segments: readonly string[]): string {
  for (const segment of segments) {
    if (segment.length === 0 || segment.includes("/") || segment.includes("\\") || segment === "." || segment === "..") {
      throw new Error(`artifacts: invalid key segment ${JSON.stringify(segment)} — keys are workspace-namespaced and path-safe`);
    }
  }
  return segments.join("/");
}
