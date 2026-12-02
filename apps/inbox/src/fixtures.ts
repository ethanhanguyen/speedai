// Seeded inbox fixtures — the deterministic starting state of the reference app.
// These same fixtures seed the quality harness scenarios (M3), so what dev sees
// and what CI grades stay the same data.
import type { EmailMessage } from "./email.ts";

const FIXED_RECEIVED_AT = "2026-12-01T09:00:00.000Z";

function email(id: string, from: string, subject: string, body: string, overrides?: Partial<EmailMessage>): EmailMessage {
  return {
    id,
    from,
    subject,
    body,
    receivedAt: FIXED_RECEIVED_AT,
    folder: "INBOX",
    ...overrides,
  };
}

/**
 * One email per triage class plus one deliberately inconclusive message:
 * urgent (2), action-needed (2), fyi (2), noise (2), inconclusive (1).
 */
export function seedInbox(): EmailMessage[] {
  return [
    email(
      "em-001",
      "client@bigco.example",
      "URGENT: production outage — need status now",
      "Our production environment is down since this morning. Please treat this as critical and get back to us ASAP.",
    ),
    email(
      "em-002",
      "ceo@acme.example",
      "Board meeting moved to tomorrow — call me ASAP",
      "The board prep call moved to tomorrow 9am. Call me as soon as you can, we need to align on the numbers.",
    ),
    email(
      "em-003",
      "pm@vendor.example",
      "Can you review the Q3 contract by Friday?",
      "Hi — can you review the attached Q3 contract and send your comments by Friday? Legal needs them to schedule the signing.",
    ),
    email(
      "em-004",
      "billing@vendor.example",
      "Action required: confirm your invoice details",
      "Action required: please confirm the billing address on invoice INV-2231 so we can process the payment this cycle.",
    ),
    email(
      "em-005",
      "sam@acme.example",
      "FYI: notes from today's sync",
      "FYI — posting the notes from today's sync here for the record. No action needed from you.",
    ),
    email(
      "em-006",
      "dana@partner.example",
      "Heads up: we updated our onboarding guide",
      "Heads up that we refreshed our onboarding guide this week. For your information only, nothing for you to do.",
    ),
    email(
      "em-007",
      "noreply@shop.example",
      "Weekly deals inside — 50% off everything",
      "Your weekly digest of deals is here. Unsubscribe any time. Today only: 50% off everything in the store!",
    ),
    email(
      "em-008",
      "promo@tools.example",
      "Last chance: your trial expires this week",
      "This is a promotional reminder that your trial ends soon. Upgrade now to keep your workspace. Unsubscribe here.",
    ),
    email(
      "em-009",
      "mika@consulting.example",
      "Quarterly planning thoughts",
      "Attached are some early thoughts ahead of the quarterly planning session. Would be good to find time to talk at some point.",
    ),
  ];
}
