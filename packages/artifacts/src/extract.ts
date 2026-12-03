// Extraction pipeline (M4): stored artifact bytes → extracted text, with the
// extractor chosen by content type and every extraction emitting the
// artifact.extracted audit event the registry declares (packages/artifacts is
// the registered producer; the workflow + console trace are the consumers).
//
// Spike decision (written tradeoff, docs/deploy.md): PDF text-layer extraction
// via unpdf (pure TS, zero system deps) — docling was evaluated and rejected
// for v0 because its Python runtime + model weights break the <15min
// fresh-deploy acceptance gate. Scanned (image-only) PDFs are out of scope for
// the text extractor; the VLM path covers image documents.
import { generateText } from "ai";
import type { AuditEventInput } from "@speedai/audit";
import { emitEvent } from "@speedai/runtime";
import type { Logger, Settings } from "@speedai/config";
import { createPricedModel, type ModelCallPayload } from "@speedai/runtime";
import type { LanguageModelV4 } from "@ai-sdk/provider";
import type { Sql } from "postgres";
import type { ArtifactBindings, ArtifactStore } from "./store.ts";

/** Content types each extractor owns. Selection is by prefix, never by filename. */
const CONTENT_TYPE_PREFIXES = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  image: "image/",
  audio: "audio/",
} as const;

/** Extractor names are config-neutral vocabulary carried in artifact.extracted. */
export type ExtractorName = "pdf-text" | "docx-text" | "vlm" | "asr";

export interface ExtractionOutput {
  extractor: ExtractorName;
  /** Extracted plain text — stored as its own artifact; referenced by outputRef. */
  text: string;
  /** Content hash of the stored extraction output. */
  outputRef: string;
}

export interface ExtractorDeps {
  sql: Sql;
  store: ArtifactStore;
  batchSize: number;
  log: Logger;
}

/**
 * Extract one stored artifact into text and store the result as a new artifact.
 * The source and output are both content-addressed; the audit trail carries
 * both hashes (artifact.extracted.outputRef → artifact.stored).
 */
export async function extractArtifact(
  deps: ExtractorDeps,
  extractors: Extractors,
  input: { bindings: ArtifactBindings; contentHash: string; contentType: string },
): Promise<ExtractionOutput> {
  const bytes = await deps.store.get({ workspaceId: input.bindings.workspaceId, contentHash: input.contentHash });
  const context: ExtractorContext = { contentType: input.contentType, bindings: input.bindings };
  const extractor = selectExtractor(extractors, input.contentType);
  deps.log.info({ contentHash: input.contentHash, extractor: extractor.name, bytes: bytes.byteLength }, "artifact extraction started");
  const text = await extractor.extract(bytes, context);
  if (text.trim().length === 0) {
    throw new Error(
      `artifacts: extractor "${extractor.name}" produced no text for ${input.contentHash} — failing loudly instead of storing an empty extraction`,
    );
  }
  const output = await deps.store.put({
    bindings: input.bindings,
    contentType: "text/plain",
    bytes: new TextEncoder().encode(text),
  });
  const event: AuditEventInput = {
    type: "artifact.extracted",
    workspaceId: input.bindings.workspaceId,
    ...(input.bindings.taskId !== undefined ? { taskId: input.bindings.taskId } : {}),
    ...(input.bindings.runId !== undefined ? { runId: input.bindings.runId } : {}),
    payload: { artifactId: input.contentHash, extractor: extractor.name, outputRef: output.contentHash },
  };
  await emitEvent(deps.sql, deps.batchSize, deps.log, event);
  deps.log.info(
    { contentHash: input.contentHash, extractor: extractor.name, outputRef: output.contentHash, chars: text.length },
    "artifact extraction complete",
  );
  return { extractor: extractor.name, text, outputRef: output.contentHash };
}

export interface ExtractorContext {
  contentType: string;
  bindings: ArtifactBindings;
}

export interface Extractors {
  pdf: { name: "pdf-text"; extract(bytes: Uint8Array, context: ExtractorContext): Promise<string> };
  docx: { name: "docx-text"; extract(bytes: Uint8Array, context: ExtractorContext): Promise<string> };
  image: { name: "vlm"; extract(bytes: Uint8Array, context: ExtractorContext): Promise<string> };
  audio: { name: "asr"; extract(bytes: Uint8Array, context: ExtractorContext): Promise<string> };
}

function selectExtractor(extractors: Extractors, contentType: string): { name: ExtractorName; extract: (bytes: Uint8Array, context: ExtractorContext) => Promise<string> } {
  if (contentType === CONTENT_TYPE_PREFIXES.pdf) {
    return extractors.pdf;
  }
  if (contentType === CONTENT_TYPE_PREFIXES.docx) {
    return extractors.docx;
  }
  if (contentType.startsWith(CONTENT_TYPE_PREFIXES.image)) {
    return extractors.image;
  }
  if (contentType.startsWith(CONTENT_TYPE_PREFIXES.audio)) {
    return extractors.audio;
  }
  throw new Error(`artifacts: no extractor is configured for content type "${contentType}" — unsupported artifact`);
}

// ------------------------------------------------------------------ pdf/docx --

export function createTextExtractors(): { pdf: Extractors["pdf"]; docx: Extractors["docx"] } {
  return {
    pdf: {
      name: "pdf-text",
      extract: async (bytes) => {
        const { extractText, getDocumentProxy } = await import("unpdf");
        const pdf = await getDocumentProxy(bytes);
        const { text } = await extractText(pdf, { mergePages: true });
        return Array.isArray(text) ? text.join("\n") : text;
      },
    },
    docx: {
      name: "docx-text",
      extract: async (bytes) => {
        const mammoth = await import("mammoth");
        const result = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
        return result.value;
      },
    },
  };
}

// ------------------------------------------------------------------- vlm/asr --

export interface VlmExtractorOptions {
  settings: Settings;
  /** The model instance bound to the configured extraction model id — fail loud when absent. */
  model: LanguageModelV4;
  sql: Sql;
  batchSize: number;
  log: Logger;
}

/**
 * Image → VLM extractor. The model call is priced through the SAME shared
 * wrapper the agent facade uses (createPricedModel) and emits model.call —
 * extraction spend is visible in the spend card like every other model call.
 * Bindings arrive per extraction, so each call is audited in its run's context.
 */
export function createVlmExtractor(options: VlmExtractorOptions): Extractors["image"] {
  const vlm = options.settings.artifacts.extraction.vlm;
  return {
    name: "vlm",
    extract: async (bytes, context) => {
      const emit: (payload: ModelCallPayload) => Promise<void> = (payload) =>
        emitEvent(options.sql, options.batchSize, options.log, {
          type: "model.call",
          workspaceId: context.bindings.workspaceId,
          ...(context.bindings.taskId !== undefined ? { taskId: context.bindings.taskId } : {}),
          ...(context.bindings.runId !== undefined ? { runId: context.bindings.runId } : {}),
          payload,
        });
      const priced = createPricedModel({
        model: options.model,
        priceTable: options.settings.runtime.pricing.models,
        policy: vlm.policy,
        log: options.log,
        emit,
      });
      const result = await generateText({
        model: priced,
        maxOutputTokens: vlm.maxOutputTokens,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: vlm.prompt },
              { type: "file", mediaType: context.contentType, data: bytes },
            ],
          },
        ],
      });
      return result.text;
    },
  };
}

export interface AsrExtractorOptions {
  settings: Settings;
  apiKey?: string | undefined;
  /** Injectable fetch — tests run against a fake; production uses globalThis.fetch. */
  fetchImpl?: typeof fetch;
}

/**
 * Audio → ASR extractor (Deepgram over HTTP). The API key is an env-only
 * optional secret; a call without one fails loudly naming the env var — never
 * a silent empty transcript.
 */
export function createAsrExtractor(options: AsrExtractorOptions): Extractors["audio"] {
  const asr = options.settings.artifacts.extraction.deepgram;
  const doFetch = options.fetchImpl ?? globalThis.fetch;
  return {
    name: "asr",
    extract: async (bytes, context) => {
      if (options.apiKey === undefined || options.apiKey.length === 0) {
        throw new Error(
          "artifacts: audio extraction is configured but no ASR API key is present — set SPEEDAI_DEEPGRAM_API_KEY in the environment (secrets never live in config files)",
        );
      }
      const url = `${asr.baseUrl}?model=${encodeURIComponent(asr.model)}`;
      const response = await doFetch(url, {
        method: "POST",
        headers: { Authorization: `Token ${options.apiKey}`, "Content-Type": context.contentType },
        body: Buffer.from(bytes),
      });
      if (!response.ok) {
        const body = await response.text().catch(() => "(unreadable body)");
        throw new Error(`artifacts: ASR request failed with HTTP ${String(response.status)} — ${body}`);
      }
      const parsed = (await response.json()) as { results?: { channels?: { alternatives?: { transcript?: string }[] }[] } };
      const transcript = parsed.results?.channels?.[0]?.alternatives?.[0]?.transcript;
      if (typeof transcript !== "string" || transcript.trim().length === 0) {
        throw new Error("artifacts: ASR response carried no transcript — failing loudly instead of storing an empty extraction");
      }
      return transcript;
    },
  };
}

