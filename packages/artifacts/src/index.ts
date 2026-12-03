// @speedai/artifacts (M4): content-addressed binary storage with pluggable
// drivers, plus the extraction pipeline (PDF/docx → text, image → VLM, audio →
// ASR) — every store put and extraction audit-wired through the artifact
// events the registry declares.
export { createArtifactStore, type ArtifactBindings, type ArtifactStore, type ArtifactStoreOptions, type StoredArtifact } from "./store.ts";
export { driverKey, type ArtifactDriver } from "./driver.ts";
export { createLocalDriver, type LocalDriverOptions } from "./local.ts";
export { createS3Client, createS3Driver, type S3ClientLike, type S3DriverOptions } from "./s3.ts";
export {
  createAsrExtractor,
  createTextExtractors,
  createVlmExtractor,
  extractArtifact,
  type ExtractorContext,
  type ExtractorName,
  type Extractors,
  type ExtractionOutput,
} from "./extract.ts";
