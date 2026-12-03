// The contracts pack's inbound surface: a ContractSource adapter (the seam apps
// bind their real connector to — mock here, connect-backed in a deployment) and
// the small mock mailbox the harness plays the owner through (approval replies
// land in the reply folder exactly as real mail would — the M2a receive path).
// The mailbox mock is pack-local test scaffolding, same role as the reference
// app's; the delivery/receive machinery itself lives once in packages/approval.
export interface ContractAttachment {
  filename: string;
  contentType: string;
  bytes: Uint8Array;
}

export interface ContractMessage {
  id: string;
  from: string;
  subject: string;
  body: string;
  receivedAt: string;
  folder: string;
  attachments?: ContractAttachment[];
}

export interface ContractSource {
  get(id: string): Promise<ContractMessage | null>;
}

/** Mock contract source: serves whatever the dev demo, tests, or harness deliver. */
export class MockContractSource implements ContractSource {
  private readonly contracts: Map<string, ContractMessage>;

  constructor(contracts: ContractMessage[] = []) {
    this.contracts = new Map(contracts.map((contract) => [contract.id, contract]));
  }

  async get(id: string): Promise<ContractMessage | null> {
    return this.contracts.get(id) ?? null;
  }

  /** Deliver a contract into the source (simulates a document arriving). */
  add(contract: ContractMessage): void {
    this.contracts.set(contract.id, contract);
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
