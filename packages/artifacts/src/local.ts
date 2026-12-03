// Local filesystem driver (M4): bytes under a configured root directory,
// workspace-namespaced by the store. Zero external dependencies — the default
// driver of the docker compose deploy story.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ArtifactDriver } from "./driver.ts";

export interface LocalDriverOptions {
  /** Directory artifact bytes live under (settings.artifacts.local.rootDir). */
  rootDir: string;
}

export function createLocalDriver(options: LocalDriverOptions): ArtifactDriver {
  return {
    async put(key, bytes) {
      const path = join(options.rootDir, key);
      await mkdir(join(path, ".."), { recursive: true });
      await writeFile(path, bytes);
    },
    async get(key) {
      const path = join(options.rootDir, key);
      const bytes = await readFile(path);
      return new Uint8Array(bytes);
    },
  };
}
