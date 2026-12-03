// Extraction pipeline tests (M4): PDF text-layer extraction (real unpdf against
// a generated fixture), docx extraction (real mammoth against a generated
// fixture), VLM extraction with the shared priced model (mock model, zero API
// cost), ASR against an injectable fake fetch, unsupported content types fail
// loudly, and artifact.extracted events carry the output hash reference.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readEvents } from "@speedai/audit";
import { createAuditTestDb, type AuditTestDb } from "@speedai/audit/testing";
import { MockLanguageModelV4 } from "ai/test";
import type { LanguageModelV4GenerateResult } from "@ai-sdk/provider";
import JSZip from "jszip";
import { createLogger, loadSettings, type Settings } from "@speedai/config";
import { createLocalDriver } from "./local.ts";
import { createArtifactStore } from "./store.ts";
import { createAsrExtractor, createTextExtractors, createVlmExtractor, extractArtifact, type Extractors } from "./extract.ts";

let db: AuditTestDb;
let rootDir: string;
let settings: Settings;
let log: ReturnType<typeof createLogger>;
let store: ReturnType<typeof createArtifactStore>;
let textExtractors: Awaited<ReturnType<typeof createTextExtractors>>;

const WORKSPACE = "ws-extract";
const BINDINGS = { workspaceId: WORKSPACE, taskId: "task-x", runId: "run-x" };

function textResult(text: string, inputTokens: number, outputTokens: number): LanguageModelV4GenerateResult {
  return {
    content: [{ type: "text", text }],
    finishReason: { unified: "stop", raw: "stop" },
    usage: {
      inputTokens: { total: inputTokens, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
      outputTokens: { total: outputTokens, text: undefined, reasoning: undefined },
    },
    warnings: [],
  } as unknown as LanguageModelV4GenerateResult;
}

/** Minimal single-page PDF whose text layer reads `expected`. */
function buildPdf(text: string): Uint8Array {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${text.length + 39} >>\nstream\nBT /F1 12 Tf 72 720 Td (${text}) Tj ET\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${String(index + 1)} 0 obj\n${body}\nendobj\n`;
  });
  const xrefAt = pdf.length;
  pdf += `xref\n0 ${String(objects.length + 1)}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${String(objects.length + 1)} /Root 1 0 R >>\nstartxref\n${String(xrefAt)}\n%%EOF`;
  return new TextEncoder().encode(pdf);
}

/** Minimal docx (OOXML zip) whose main document reads `text`. */
async function buildDocx(text: string): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    '<?xml version="1.0" encoding="UTF-8"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      "</Types>",
  );
  zip.folder("_rels")?.file(
    ".rels",
    '<?xml version="1.0" encoding="UTF-8"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
      "</Relationships>",
  );
  zip.folder("word")?.file(
    "document.xml",
    '<?xml version="1.0" encoding="UTF-8"?>' +
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      `<w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`,
  );
  return zip.generateAsync({ type: "uint8array" });
}

function extractors(): Extractors {
  return {
    ...textExtractors,
    image: createVlmExtractor({
      settings,
      model: new MockLanguageModelV4({ modelId: "mock-model", doGenerate: textResult("Merchant: Acme; Total: 42.00 USD", 10, 8) }),
      sql: db.appSql,
      batchSize: settings.audit.insertBatchSize,
      log,
    }),
    audio: createAsrExtractor({
      settings,
      apiKey: "test-key",
      fetchImpl: (async () =>
        new Response(JSON.stringify({ results: { channels: [{ alternatives: [{ transcript: "meeting notes dictated" }] }] } }), { status: 200 })) as typeof fetch,
    }),
  };
}

async function events(workspaceId: string) {
  return (await readEvents(db.appSql, { workspaceId, limit: 1_000 })).events;
}

async function storeArtifact(contentType: string, bytes: Uint8Array): Promise<string> {
  const stored = await store.put({ bindings: BINDINGS, contentType, bytes });
  return stored.contentHash;
}

beforeAll(async () => {
  db = await createAuditTestDb();
  rootDir = await mkdtemp(join(tmpdir(), "extract-"));
  settings = loadSettings({ env: { SPEEDAI_DATABASE_URL: db.appUrl, SPEEDAI_DBOS_SYSTEM_URL: db.appUrl } }).settings;
  log = createLogger(settings, { workspaceId: WORKSPACE });
  store = createArtifactStore({
    sql: db.appSql,
    driver: createLocalDriver({ rootDir }),
    batchSize: settings.audit.insertBatchSize,
    maxUploadBytes: settings.artifacts.maxUploadBytes,
    log,
  });
  textExtractors = await createTextExtractors();
}, 60_000);

afterAll(async () => {
  await db?.stop();
  await rm(rootDir, { recursive: true, force: true });
}, 60_000);

describe("extraction pipeline", () => {
  it("extracts PDF text and stores the output as its own artifact (audit refs both hashes)", async () => {
    const hash = await storeArtifact("application/pdf", buildPdf("Invoice total 42"));
    const result = await extractArtifact({ sql: db.appSql, store, batchSize: settings.audit.insertBatchSize, log }, extractors(), {
      bindings: BINDINGS,
      contentHash: hash,
      contentType: "application/pdf",
    });
    expect(result.extractor).toBe("pdf-text");
    expect(result.text).toContain("Invoice total 42");

    const extracted = (await events(WORKSPACE)).filter((event) => event.type === "artifact.extracted").at(-1);
    expect(extracted?.payload).toMatchObject({ artifactId: hash, extractor: "pdf-text", outputRef: result.outputRef });
    // The output reference resolves: the extraction output is itself an artifact.
    const output = await store.get({ workspaceId: WORKSPACE, contentHash: result.outputRef });
    expect(new TextDecoder().decode(output)).toContain("Invoice total 42");
  });

  it("extracts docx text", async () => {
    const hash = await storeArtifact("application/vnd.openxmlformats-officedocument.wordprocessingml.document", await buildDocx("Contract clause one"));
    const result = await extractArtifact({ sql: db.appSql, store, batchSize: settings.audit.insertBatchSize, log }, extractors(), {
      bindings: BINDINGS,
      contentHash: hash,
      contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
    expect(result.extractor).toBe("docx-text");
    expect(result.text).toContain("Contract clause one");
  });

  it("extracts images via the VLM with a priced, audited model.call (mock model — zero API cost)", async () => {
    const hash = await storeArtifact("image/png", new TextEncoder().encode("pretend png bytes"));
    const result = await extractArtifact({ sql: db.appSql, store, batchSize: settings.audit.insertBatchSize, log }, extractors(), {
      bindings: BINDINGS,
      contentHash: hash,
      contentType: "image/png",
    });
    expect(result.extractor).toBe("vlm");
    expect(result.text).toContain("Total: 42.00 USD");

    const modelCall = (await events(WORKSPACE)).filter((event) => event.type === "model.call").at(-1);
    expect(modelCall?.payload).toMatchObject({ model: "mock-model", policy: "default" });
    expect(modelCall?.taskId).toBe(BINDINGS.taskId);
  });

  it("extracts audio via ASR with an injectable fetch", async () => {
    const hash = await storeArtifact("audio/wav", new TextEncoder().encode("pretend wav bytes"));
    const result = await extractArtifact({ sql: db.appSql, store, batchSize: settings.audit.insertBatchSize, log }, extractors(), {
      bindings: BINDINGS,
      contentHash: hash,
      contentType: "audio/wav",
    });
    expect(result.extractor).toBe("asr");
    expect(result.text).toContain("meeting notes dictated");
  });

  it("fails loudly on unsupported content types and on a missing ASR key", async () => {
    const hash = await storeArtifact("application/octet-stream", new TextEncoder().encode("mystery bytes"));
    await expect(
      extractArtifact({ sql: db.appSql, store, batchSize: settings.audit.insertBatchSize, log }, extractors(), {
        bindings: BINDINGS,
        contentHash: hash,
        contentType: "application/octet-stream",
      }),
    ).rejects.toThrow(/no extractor is configured/);

    const audioHash = await storeArtifact("audio/wav", new TextEncoder().encode("pretend wav bytes"));
    const noKey = { ...extractors(), audio: createAsrExtractor({ settings, fetchImpl: (async () => new Response("{}", { status: 200 })) as typeof fetch }) };
    await expect(
      extractArtifact({ sql: db.appSql, store, batchSize: settings.audit.insertBatchSize, log }, noKey, {
        bindings: BINDINGS,
        contentHash: audioHash,
        contentType: "audio/wav",
      }),
    ).rejects.toThrow(/SPEEDAI_DEEPGRAM_API_KEY/);
  });
});
