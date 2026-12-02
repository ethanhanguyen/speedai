// Email surface of the inbox reference app. The adapter interface is the seam
// packages/connect (M4) fills with IMAP/Graph; the mock adapter is what makes the
// whole workflow runnable — and gradable — with zero external dependencies.
export interface EmailMessage {
  id: string;
  from: string;
  subject: string;
  body: string;
  receivedAt: string;
  folder: string;
}

export interface EmailAdapter {
  /** Every message currently in the folder (intake picks up new ones per poll). */
  list(folder: string): Promise<EmailMessage[]>;
  /** One message by id, or null when it no longer exists. */
  get(id: string): Promise<EmailMessage | null>;
}
