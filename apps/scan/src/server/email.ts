// Email is the scan's only storage: the owner's review email IS the queue, the
// client's confirmation IS the receipt. No drip, no sequences — three sends in
// the whole lifecycle. Without SMTP configured, sends are skipped and the skip
// is stated in the API response — never silent.
import { createTransport } from "nodemailer";
import type { Transporter } from "nodemailer";
import type { ScanOnlySettings } from "@speedai/config";
import { createLogger } from "@speedai/config";
import type { DecisionDocument } from "@speedai/scan-rubric";

interface MailTargets {
  /** The owner mailbox (from) — also the review queue. */
  readonly notifyEmail: string;
  /** The client's address, once submitted. */
  readonly clientEmail: string;
  /** Absolute origin, so links in emails resolve. */
  readonly origin: string;
}

function transport(settings: ScanOnlySettings): Transporter | null {
  if (settings.scan.smtpUrl === undefined) {
    return null;
  }
  return createTransport(settings.scan.smtpUrl);
}

/** Owner review notice: the document inline (readable text) + findings preview + the deliver link. */
export async function sendReviewNotice(
  settings: ScanOnlySettings,
  targets: Pick<MailTargets, "notifyEmail" | "origin">,
  document: DecisionDocument,
  findings: readonly { readonly id: string; readonly severity: string; readonly statement: string }[],
  deliverUrl: string,
): Promise<boolean> {
  const log = createLogger(settings, { workspaceId: "scan" });
  const mailer = transport(settings);
  if (mailer === null) {
    log.warn("scan: no SMTP configured — review notice skipped (stated posture)");
    return false;
  }
  const lines: string[] = [
    "A Ground Truth Review was submitted. Deterministic document follows — read it, then deliver:",
    "",
    `Verdict: ${document.triage.verdict} (fit ${document.triage.fitScore}/100)`,
    ...document.hoursRiskMap.rows.map(
      (r) => `- ${r.workflow}: ${r.volumePerWeek} cases/wk × ${r.minutesPerCase} min = ${r.hoursPerWeek} h/wk (${r.annualHours}/yr) — ${r.riskTier}`,
    ),
    ...document.defensibility.perWorkflow.map(
      (w) => `- ${w.workflow}: defensibility ${w.total}/20 — ${w.verdict}`,
    ),
    "",
    `Reconciliation: ${document.reconciliation.statement}`,
    "",
    findings.length > 0
      ? "Review checks (a preview — the deliver page is authoritative):"
      : "Review checks: none — the answers are internally consistent. Still read the document: you are the pass.",
    ...findings.map((f) => `- [${f.severity}] ${f.statement}`),
    "",
    `Deliver to the client (this click emails their copy): ${deliverUrl}`,
    "",
    "If anything in this document looks wrong, it came from the client's answers — the derivation is printed next to every number, and a corrected scan can be started from the deliver page.",
  ];
  await mailer.sendMail({
    from: targets.notifyEmail,
    to: targets.notifyEmail,
    subject: `Ground Truth Review — ${document.hoursRiskMap.rows[0]?.workflow ?? "workflow"} (in review)`,
    text: lines.join("\n"),
  });
  log.info({ findings: findings.length }, "scan: review notice sent");
  return true;
}

/** Client confirmation: receipt only — no document, no link. The review pass comes first. */
export async function sendClientConfirmation(settings: ScanOnlySettings, targets: MailTargets): Promise<boolean> {
  const log = createLogger(settings, { workspaceId: "scan" });
  const mailer = transport(settings);
  if (mailer === null) {
    log.warn({ to: targets.clientEmail }, "scan: no SMTP configured — client confirmation skipped (stated posture)");
    return false;
  }
  await mailer.sendMail({
    from: targets.notifyEmail,
    to: targets.clientEmail,
    subject: "Ground Truth Review received — a human is reading it",
    text: [
      "Your Ground Truth Review answers arrived.",
      "",
      "What happens now: a human reads the generated document before anything is sent to you. That pass is the point of the tool — the numbers all trace to your own answers, but a person checks the reading before you rely on it.",
      "",
      "One more email when it is ready. No sequences, no follow-ups — this is not a lead machine.",
    ].join("\n"),
  });
  log.info({ to: targets.clientEmail }, "scan: client confirmation sent");
  return true;
}

/** The one delivery: the reviewed document link, sent to the client by the owner's click. */
export async function sendDelivery(settings: ScanOnlySettings, targets: MailTargets, reportUrl: string): Promise<boolean> {
  const log = createLogger(settings, { workspaceId: "scan" });
  const mailer = transport(settings);
  if (mailer === null) {
    log.warn({ to: targets.clientEmail }, "scan: no SMTP configured — delivery skipped (stated posture)");
    return false;
  }
  await mailer.sendMail({
    from: targets.notifyEmail,
    to: targets.clientEmail,
    subject: "Your Ground Truth Review is ready",
    text: [
      "Your Ground Truth Review has been through the human review pass.",
      "",
      reportUrl,
      "",
      "Every number traces to an answer you gave; every derivation is printed next to it. The rubric is public: https://github.com/ethanhanguyen/speedai/blob/main/docs/scan-rubric.md",
      "",
      "One email. No sequences. If you never want another, that was the last one.",
    ].join("\n"),
  });
  log.info({ to: targets.clientEmail }, "scan: delivery sent");
  return true;
}
