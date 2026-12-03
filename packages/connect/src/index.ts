// @speedai/connect (M4): the production email adapter behind the SAME
// EmailAdapter seam apps/inbox has used since M1c. IMAP via imapflow
// (injectable client — tests run against a fake, zero external API calls).
export { createImapEmailAdapter, walkParts, type ImapAdapterOptions, type ImapBodyNode, type ImapClientLike, type ImapEnvelope, type ImapFetchMessage } from "./imap.ts";
export { imapflowFactory } from "./imapflowFactory.ts";
export type { EmailAdapter, EmailAttachment, EmailMessage } from "./types.ts";
