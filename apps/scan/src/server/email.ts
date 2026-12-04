// One honest email — the delivery notice after human review. No sequences, no
// drips: a single send through the deployment's SMTP relay (nodemailer), or a
// logged no-op when no relay is configured (dev posture, stated not silent).
import { createTransport } from "nodemailer";
import type { Settings } from "@speedai/config";
import { createLogger } from "@speedai/config";
import type { Transporter } from "nodemailer";

interface DeliveryNotice {
  readonly reportUrl: string;
  readonly workflowName: string;
}

export async function sendDeliveryNotice(settings: Settings, to: string, notice: DeliveryNotice): Promise<boolean> {
  const log = createLogger(settings, { workspaceId: "scan" });
  if (settings.scan.smtpUrl === undefined) {
    log.warn({ to }, "scan: no SMTP relay configured — delivery notice logged, not sent (dev posture)");
    return false;
  }
  const transport: Transporter = createTransport(settings.scan.smtpUrl);
  await transport.sendMail({
    from: settings.scan.notifyEmail ?? "scan@speedaitech.com",
    to,
    subject: "Your Ground Truth Review is ready",
    text: [
      `Your Ground Truth Review for "${notice.workflowName}" is ready.`,
      "",
      "A human read it before this link reached you — that is the point of the tool.",
      notice.reportUrl,
      "",
      "One email. No sequences. If you never want another, that was the last one.",
    ].join("\n"),
  });
  log.info({ to }, "scan: delivery notice sent");
  return true;
}
