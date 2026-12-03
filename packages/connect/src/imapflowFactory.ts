// Production IMAP client factory (M4): the only file that imports imapflow.
// Injected into createImapEmailAdapter by the deploying app; tests inject a
// fake instead, so CI never opens a network connection.
import { ImapFlow } from "imapflow";
import type { ImapAdapterOptions, ImapClientLike, ImapFetchMessage } from "./imap.ts";

export function imapflowFactory(options: ImapAdapterOptions): ImapClientLike {
  const client = new ImapFlow({
    host: options.host,
    port: options.port,
    secure: options.secure,
    auth: { user: options.user, pass: options.password },
    logger: false,
  });
  return {
    connect: () => client.connect(),
    logout: () => client.logout(),
    getMailboxLock: (folder) => client.getMailboxLock(folder) as unknown as Promise<() => Promise<void>>,
    // ImapFlow's fetch yields { uid, envelope, bodyStructure } for this query shape.
    fetch: (range, query) => client.fetch(range as never, query as never) as unknown as AsyncIterable<ImapFetchMessage>,
    download: async (uid, partId) => (await client.download(uid, partId, { uid: true })) as unknown as { content: AsyncIterable<Buffer> },
  };
}
