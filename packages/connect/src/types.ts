// The email seam (M1c → M4). The interface moves to packages/connect so the
// production adapter and the app share ONE definition (SDK packages must never
// import apps); apps/inbox re-exports it for its existing consumers.
export interface EmailAttachment {
  filename: string;
  contentType: string;
  bytes: Uint8Array;
}

export interface EmailMessage {
  id: string;
  from: string;
  subject: string;
  body: string;
  receivedAt: string;
  folder: string;
  /** Binary parts (M4): routed through packages/artifacts by the workflows. */
  attachments?: EmailAttachment[];
}

export interface EmailAdapter {
  /** Every message currently in the folder (intake picks up new ones per poll). */
  list(folder: string): Promise<EmailMessage[]>;
  /** One message by id, or null when it no longer exists. */
  get(id: string): Promise<EmailMessage | null>;
}
