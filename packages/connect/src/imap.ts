// Production email adapter (M4): IMAP, implementing the SAME EmailAdapter seam
// apps/inbox has used since M1c (now defined here — one interface, no copies).
//
// The ImapFlow client is injectable: the translation logic (envelope → message,
// body-structure walk for text + attachments, folder bookkeeping) is tested
// against a fake — no live mail server in CI (zero external API calls). The
// production factory (imapflowFactory.ts) is the only file that imports imapflow.
//
// Provider decision (written tradeoff): IMAP for v0; Microsoft Graph deferred —
// a second transport before a real deployment exercises the first violates
// one-implementation-per-concern. The seam a Graph adapter lands behind is this
// same EmailAdapter interface.
import type { EmailAdapter, EmailAttachment, EmailMessage } from "./types.ts";

export type { EmailAdapter, EmailAttachment, EmailMessage } from "./types.ts";

/** The subset of ImapFlow's surface the adapter uses (fake-able in tests). */
export interface ImapClientLike {
  connect(): Promise<void>;
  logout(): Promise<void>;
  /** ImapFlow's mailbox lock — holds the selected folder for the duration. */
  getMailboxLock(folder: string): Promise<() => Promise<void>>;
  fetch(range: string | { uid: string }, query: { envelope: boolean; bodyStructure: boolean; uid: boolean }): AsyncIterable<ImapFetchMessage>;
  /** Download one MIME part's content (attachments and text parts). */
  download(uid: string, partId: string): Promise<{ content: AsyncIterable<Buffer> | ReadableStream<Uint8Array> | Buffer }>;
}

export interface ImapEnvelope {
  from?: string;
  subject?: string;
  date?: Date | string;
}

export interface ImapBodyNode {
  part?: string;
  type?: string;
  disposition?: string | false;
  dispositionParameters?: Record<string, string>;
  parameters?: Record<string, string>;
  childNodes?: ImapBodyNode[];
}

export interface ImapFetchMessage {
  uid: number;
  envelope?: ImapEnvelope;
  bodyStructure?: ImapBodyNode;
}

export interface ImapAdapterOptions {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  password: string;
  /** Injectable client factory — tests pass a fake; production wires ImapFlow. */
  clientFactory: (options: ImapAdapterOptions) => ImapClientLike;
}

export function createImapEmailAdapter(options: ImapAdapterOptions): EmailAdapter {
  // Folders seen during list() — get(id) searches the folder the id was listed
  // from (an IMAP uid is per-folder; the app's get() has no folder argument).
  const folderOfId = new Map<string, string>();

  const fetchInto = async (folder: string, range: string | { uid: string }): Promise<EmailMessage[]> => {
    const client = options.clientFactory(options);
    await client.connect();
    try {
      const release = await client.getMailboxLock(folder);
      try {
        const messages: EmailMessage[] = [];
        for await (const raw of client.fetch(range, { envelope: true, bodyStructure: true, uid: true })) {
          const message = await toMessage(client, raw, folder);
          messages.push(message);
          folderOfId.set(message.id, folder);
        }
        return messages;
      } finally {
        await release();
      }
    } finally {
      await client.logout();
    }
  };

  return {
    async list(folder) {
      return fetchInto(folder, { uid: "1:*" });
    },
    async get(id) {
      const folder = folderOfId.get(id);
      if (folder === undefined) {
        // Never listed in this process — an id from before a restart. Fail with a
        // loud, actionable null contract: callers treat null as "no longer exists".
        return null;
      }
      const found = await fetchInto(folder, { uid: id });
      return found[0] ?? null;
    },
  };
}

async function toMessage(client: ImapClientLike, raw: ImapFetchMessage, folder: string): Promise<EmailMessage> {
  if (raw.envelope === undefined) {
    throw new Error(`connect: IMAP message ${String(raw.uid)} in "${folder}" has no envelope — refusing to fabricate an empty email`);
  }
  const attachments: EmailAttachment[] = [];
  let body = "";
  for (const part of walkParts(raw.bodyStructure)) {
    const downloaded = await client.download(String(raw.uid), part.partId);
    const bytes = await toBytes(downloaded.content);
    if (part.kind === "text") {
      body += new TextDecoder().decode(bytes);
    } else {
      attachments.push({ filename: part.filename, contentType: part.contentType, bytes });
    }
  }
  const receivedAt = raw.envelope.date;
  return {
    id: String(raw.uid),
    from: raw.envelope.from ?? "(unknown sender)",
    subject: raw.envelope.subject ?? "(no subject)",
    body,
    receivedAt: receivedAt !== undefined ? new Date(receivedAt).toISOString() : new Date(0).toISOString(),
    folder,
    ...(attachments.length > 0 ? { attachments } : {}),
  };
}

interface ResolvedPart {
  partId: string;
  kind: "text" | "attachment";
  filename: string;
  contentType: string;
}

/** Walk the body structure: text leaves become the body, attachments become files. */
export function walkParts(root: ImapBodyNode | undefined): ResolvedPart[] {
  const parts: ResolvedPart[] = [];
  const walk = (node: ImapBodyNode): void => {
    const disposition = typeof node.disposition === "string" ? node.disposition.toLowerCase() : "";
    const partId = node.part ?? "";
    if (disposition === "attachment") {
      parts.push({
        partId,
        kind: "attachment",
        filename: node.dispositionParameters?.["filename"] ?? node.parameters?.["name"] ?? "attachment",
        contentType: node.type ?? "application/octet-stream",
      });
    } else if (typeof node.type === "string" && node.type.startsWith("text/")) {
      parts.push({ partId, kind: "text", filename: "", contentType: node.type });
    }
    for (const child of node.childNodes ?? []) {
      walk(child);
    }
  };
  walk(root ?? {});
  return parts;
}

async function toBytes(content: AsyncIterable<Buffer> | ReadableStream<Uint8Array> | Buffer): Promise<Uint8Array> {
  if (content instanceof Buffer) {
    return new Uint8Array(content);
  }
  const chunks: Uint8Array[] = [];
  const stream = content as AsyncIterable<Buffer>;
  for await (const chunk of stream) {
    chunks.push(new Uint8Array(chunk));
  }
  const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}
