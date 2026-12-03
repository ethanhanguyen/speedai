// Mock email adapter (M1c): serves the seeded fixtures. The future harness seed
// and the dev demo read the same data; packages/connect (M4) swaps in IMAP/Graph
// behind the same EmailAdapter interface. add() lets the dev demo and tests play
// the owner: approval replies land in the reply folder exactly as real mail would.
import type { EmailAdapter, EmailMessage } from "./email.ts";
import { seedInbox } from "./fixtures.ts";

export class MockEmailAdapter implements EmailAdapter {
  private readonly messages: Map<string, EmailMessage>;

  constructor(messages: EmailMessage[] = seedInbox()) {
    this.messages = new Map(messages.map((message) => [message.id, message]));
  }

  async list(folder: string): Promise<EmailMessage[]> {
    return [...this.messages.values()].filter((message) => message.folder === folder);
  }

  async get(id: string): Promise<EmailMessage | null> {
    return this.messages.get(id) ?? null;
  }

  /** Deliver a message into the adapter (simulates mail arriving). */
  add(message: EmailMessage): void {
    this.messages.set(message.id, message);
  }

  /** Remove a message (test hygiene: consumed mail leaves the folder). */
  remove(id: string): void {
    this.messages.delete(id);
  }
}
