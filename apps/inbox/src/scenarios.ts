// The inbox quality harness scenarios (M3 + M3.5): 21 seeded synthetic cases,
// deterministic from a fixed template set — the same triage classes the seed
// inbox demonstrates, expanded with combinatorial variations so the harness
// exercises every label, the rules' boundary cases, AND the v2 graph branch
// (missing information → askHuman → resume with the typed answer). Disclosed as
// synthetic (docs/workflows.md); ground truth is the label the deterministic
// rules MUST produce, which is exactly what makes the graders deterministic.
import type { Scenario } from "@speedai/quality";
import type { TriageLabel } from "./config.ts";

interface EmailTemplate {
  from: string;
  subject: string;
  body: string;
  label: TriageLabel;
}

const TEMPLATES: readonly EmailTemplate[] = [
  // urgent — the urgent keyword rules hit
  { from: "client@bigco.example", subject: "URGENT: production outage — need status now", body: "Our production environment is down since this morning. Please treat this as critical and get back to us ASAP.", label: "urgent" },
  { from: "ceo@acme.example", subject: "Board meeting moved — call me ASAP", body: "The board prep call moved to tomorrow 9am. Call me as soon as you can.", label: "urgent" },
  { from: "ops@vendor.example", subject: "Critical: payment pipeline is failing", body: "Critical issue: payments are failing in production. We need immediate help.", label: "urgent" },
  { from: "legal@partner.example", subject: "Immediately stop the shipment", body: "We need you to act immediately — the shipment contains the wrong units.", label: "urgent" },
  // action-needed — the action phrases hit
  { from: "pm@vendor.example", subject: "Can you review the Q3 contract by Friday?", body: "Can you review the attached Q3 contract and send your comments by Friday?", label: "action-needed" },
  { from: "billing@vendor.example", subject: "Action required: confirm your invoice details", body: "Action required: please confirm the billing address on invoice INV-2231.", label: "action-needed" },
  { from: "sam@acme.example", subject: "Please approve the design update", body: "Please approve the design update so we can ship this sprint.", label: "action-needed" },
  { from: "hr@acme.example", subject: "Confirm your attendance for the offsite", body: "Could you confirm whether you will attend the offsite next month?", label: "action-needed" },
  { from: "dan@client.example", subject: "Let me know about the proposal", body: "Let me know what you think about the proposal when you get a chance.", label: "action-needed" },
  // fyi — the fyi markers hit
  { from: "sam@acme.example", subject: "FYI: notes from today's sync", body: "FYI — posting the notes from today's sync here for the record.", label: "fyi" },
  { from: "dana@partner.example", subject: "Heads up: we updated our onboarding guide", body: "Heads up that we refreshed our onboarding guide this week.", label: "fyi" },
  { from: "team@acme.example", subject: "For your information: holiday schedule", body: "For your information, the office holiday schedule is attached.", label: "fyi" },
  { from: "kim@vendor.example", subject: "FYI: maintenance window on Saturday", body: "FYI — scheduled maintenance this Saturday 02:00-04:00 UTC.", label: "fyi" },
  // noise — the noise patterns hit
  { from: "noreply@shop.example", subject: "Weekly deals inside — 50% off everything", body: "Your weekly digest of deals is here. Unsubscribe any time.", label: "noise" },
  { from: "promo@tools.example", subject: "Last chance: your trial expires this week", body: "This is a promotional reminder that your trial ends soon. Unsubscribe here.", label: "noise" },
  { from: "newsletter@daily.example", subject: "Daily digest: top stories", body: "Your daily newsletter is here. Unsubscribe from this newsletter any time.", label: "noise" },
  { from: "marketing@cloud.example", subject: "Webinar invitation: scale your stack", body: "Join our marketing webinar to learn how to scale. Unsubscribe below.", label: "noise" },
  { from: "no-reply@notifications.example", subject: "Your account statement is ready", body: "This is an automated notification. Do not reply to this no-reply address.", label: "noise" },
  // boundary case: an inconclusive message — rules are inconclusive, the config
  // fallback label (or the LLM path) decides. Ground truth tracks the fallback.
  { from: "mika@consulting.example", subject: "Quarterly planning thoughts", body: "Attached are some early thoughts ahead of the quarterly planning session. Would be good to find time to talk at some point.", label: "fyi" },
  // boundary case: urgent keywords AND an action phrase — urgent rules run first;
  // ground truth is urgent.
  { from: "vp@acme.example", subject: "URGENT: please confirm the incident report", body: "Please confirm the incident report urgently — the board asks for it today.", label: "urgent" },
  // M3.5 branched scenario: action-needed AND missing information — the run must
  // ASK the owner (askHuman) and reply with the owner's answer, never invent.
  { from: "client@vendor.example", subject: "Need the invoice from last month", body: "can you send me the invoice for last month? Our books are due.", label: "action-needed" },
];

/**
 * The 21 seeded scenarios. Deterministic by construction: fixed templates, fixed
 * order, ids derived from the label and index — the same run data on every
 * machine, every CI run, no randomness anywhere.
 */
export function inboxScenarios(): Scenario[] {
  return TEMPLATES.map((template, index) => ({
    id: `inbox-${String(index + 1).padStart(2, "0")}-${template.label}`,
    description: `${template.label}: "${template.subject}"`,
    input: {
      email: {
        id: `harness-${String(index + 1).padStart(2, "0")}`,
        from: template.from,
        subject: template.subject,
        body: template.body,
        receivedAt: "2026-12-01T09:00:00.000Z",
      },
    },
    expected: { "classification.label": template.label },
  }));
}
