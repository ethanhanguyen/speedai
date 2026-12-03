// IMAP adapter tests (M4): the translation logic against a fake ImapFlow client
// — envelope → message, body walk (text + attachments), folder bookkeeping for
// get(id), and loud failures. No live mail server in CI.
import { describe, expect, it } from "vitest";
import { createImapEmailAdapter, walkParts, type ImapBodyNode, type ImapClientLike, type ImapFetchMessage } from "./imap.ts";

const OPTIONS = {
  host: "mail.example.com",
  port: 993,
  secure: true,
  user: "bot@example.com",
  password: "pw",
  clientFactory: () => {
    throw new Error("replaced per test");
  },
} as const;

interface CannedMessage {
  uid: number;
  envelope: { from: string; subject: string; date: string };
  bodyStructure: ImapBodyNode;
  text: string;
  attachments?: { partId: string; filename: string; contentType: string; bytes: Uint8Array }[];
}

function fakeClient(messages: CannedMessage[], folders: string[]) {
  const calls: string[] = [];
  const client: ImapClientLike = {
    connect: async () => {
      calls.push("connect");
    },
    logout: async () => {
      calls.push("logout");
    },
    getMailboxLock: async (folder) => {
      if (!folders.includes(folder)) {
        throw new Error(`NO such mailbox: ${folder}`);
      }
      calls.push(`lock:${folder}`);
      return async () => {
        calls.push(`release:${folder}`);
      };
    },
    fetch: async function* (range) {
      const wanted = typeof range === "string" ? range : range.uid;
      for (const message of messages) {
        const uid = String(message.uid);
        if (wanted === uid || wanted === "1:*" || (wanted.endsWith(":*") && Number.parseInt(wanted, 10) <= message.uid)) {
          yield { uid: message.uid, envelope: message.envelope, bodyStructure: message.bodyStructure } satisfies ImapFetchMessage;
        }
      }
    },
    download: async (uid, partId) => {
      calls.push(`download:${uid}:${partId}`);
      const message = messages.find((candidate) => String(candidate.uid) === uid);
      if (message === undefined) {
        throw new Error(`no message ${uid}`);
      }
      if (partId === "1") {
        return { content: Buffer.from(message.text) };
      }
      const attachment = message.attachments?.find((candidate) => candidate.partId === partId);
      if (attachment === undefined) {
        throw new Error(`no part ${partId}`);
      }
      return { content: Buffer.from(attachment.bytes) };
    },
  };
  return { client, calls };
}

const PLAIN_STRUCTURE: ImapBodyNode = {
  part: "1",
  type: "text/plain",
  childNodes: [],
};

const RECEIPT_BYTES = new TextEncoder().encode("fake png bytes");

const CANNED: CannedMessage[] = [
  {
    uid: 101,
    envelope: { from: "Alice <alice@acme.com>", subject: "Receipt attached", date: "2026-12-01T10:00:00Z" },
    bodyStructure: {
      type: "multipart/mixed",
      childNodes: [
        PLAIN_STRUCTURE,
        {
          part: "2",
          type: "image/png",
          disposition: "attachment",
          dispositionParameters: { filename: "receipt.png" },
        },
      ],
    },
    text: "Please process the attached receipt.",
    attachments: [{ partId: "2", filename: "receipt.png", contentType: "image/png", bytes: RECEIPT_BYTES }],
  },
];

describe("imap adapter", () => {
  it("translates envelopes + body structure into EmailMessages with attachments", async () => {
    const fake = fakeClient(CANNED, ["INBOX"]);
    const adapter = createImapEmailAdapter({ ...OPTIONS, clientFactory: () => fake.client });
    const messages = await adapter.list("INBOX");
    expect(messages.length).toBe(1);
    const message = messages[0];
    if (message === undefined) {
      throw new Error("expected exactly one message");
    }
    expect(message.id).toBe("101");
    expect(message.from).toBe("Alice <alice@acme.com>");
    expect(message.subject).toBe("Receipt attached");
    expect(message.body).toContain("Please process the attached receipt.");
    expect(message.folder).toBe("INBOX");
    expect(message.attachments?.[0]).toMatchObject({ filename: "receipt.png", contentType: "image/png" });
    expect(Array.from(message.attachments?.[0]?.bytes ?? [])).toEqual(Array.from(RECEIPT_BYTES));
    expect(fake.calls).toContain("download:101:1");
    expect(fake.calls).toContain("download:101:2");
  });

  it("get(id) resolves the folder the id was listed from", async () => {
    const fake = fakeClient(CANNED, ["INBOX"]);
    const adapter = createImapEmailAdapter({ ...OPTIONS, clientFactory: () => fake.client });
    await adapter.list("INBOX");
    const message = await adapter.get("101");
    expect(message?.subject).toBe("Receipt attached");
  });

  it("get(id) for an unknown id returns null (never a fabricated message)", async () => {
    const fake = fakeClient(CANNED, ["INBOX"]);
    const adapter = createImapEmailAdapter({ ...OPTIONS, clientFactory: () => fake.client });
    expect(await adapter.get("404")).toBeNull();
  });

  it("an unknown folder fails loudly", async () => {
    const fake = fakeClient(CANNED, ["INBOX"]);
    const adapter = createImapEmailAdapter({ ...OPTIONS, clientFactory: () => fake.client });
    await expect(adapter.list("Nope")).rejects.toThrow(/NO such mailbox/);
  });

  it("an envelope-less message fails loudly instead of fabricating an email", async () => {
    const broken: CannedMessage[] = [{ uid: 7, envelope: undefined as unknown as CannedMessage["envelope"], bodyStructure: PLAIN_STRUCTURE, text: "x" }];
    const fake = fakeClient(broken, ["INBOX"]);
    const adapter = createImapEmailAdapter({ ...OPTIONS, clientFactory: () => fake.client });
    await expect(adapter.list("INBOX")).rejects.toThrow(/no envelope/);
  });
});

describe("body-structure walk", () => {
  it("collects text leaves and attachments with their part ids", () => {
    const parts = walkParts(CANNED[0]?.bodyStructure);
    expect(parts).toEqual([
      { partId: "1", kind: "text", filename: "", contentType: "text/plain" },
      { partId: "2", kind: "attachment", filename: "receipt.png", contentType: "image/png" },
    ]);
  });
});
