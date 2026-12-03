// The email seam now lives in packages/connect (M4) so the production adapter
// and this app share ONE interface definition — SDK packages must never import
// apps, so the definition moved down, not the app up.
export type { EmailAdapter, EmailAttachment, EmailMessage } from "@speedai/connect";
