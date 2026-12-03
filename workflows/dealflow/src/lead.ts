// The dealflow pack's inbound surface: a DealSource adapter (the seam apps bind
// their real connector to — mock here, connect-backed in a deployment) and the
// small mock mailbox the harness plays the owner through (approval replies land
// in the reply folder exactly as real mail would — the M2a receive path).
export interface LeadAttachment {
  filename: string;
  contentType: string;
  bytes: Uint8Array;
}

export interface LeadMessage {
  id: string;
  from: string;
  subject: string;
  body: string;
  receivedAt: string;
  folder: string;
  attachments?: LeadAttachment[];
}

export interface DealSource {
  get(id: string): Promise<LeadMessage | null>;
}

/** Mock deal source: serves whatever the dev demo, tests, or harness deliver. */
export class MockDealSource implements DealSource {
  private readonly leads: Map<string, LeadMessage>;

  constructor(leads: LeadMessage[] = []) {
    this.leads = new Map(leads.map((lead) => [lead.id, lead]));
  }

  async get(id: string): Promise<LeadMessage | null> {
    return this.leads.get(id) ?? null;
  }

  /** Deliver a lead into the source (simulates a deck arriving). */
  add(lead: LeadMessage): void {
    this.leads.set(lead.id, lead);
  }
}

export interface MailboxMessage {
  id: string;
  from: string;
  subject: string;
  body: string;
  receivedAt: string;
  folder: string;
}

/** Mock mailbox: receives approval deliveries and the owner's replies. */
export class MockMailbox {
  private readonly messages: Map<string, MailboxMessage>;

  constructor(messages: MailboxMessage[] = []) {
    this.messages = new Map(messages.map((message) => [message.id, message]));
  }

  list(folder: string): MailboxMessage[] {
    return [...this.messages.values()].filter((message) => message.folder === folder);
  }

  get(id: string): MailboxMessage | null {
    return this.messages.get(id) ?? null;
  }

  /** Deliver a message into the mailbox (approval delivery or the owner's reply). */
  add(message: MailboxMessage): void {
    this.messages.set(message.id, message);
  }
}
