// @speedai/approval — the human approval gateway (M2a): a persistent approval
// queue with SLA escalation chains, audited decision records, and owner-facing
// delivery channels. Public surface only.
export {
  ApprovalSlaExhaustedError,
  createApprovalGateway,
  migrateApproval,
  processApprovalReply,
  type ApprovalDecisionRecord,
  type ApprovalGateway,
  type ApprovalRequestRow,
  type SubmitDecisionInput,
  type SubmitDecisionResult,
} from "./gateway.ts";
export { APPROVAL_SUBJECT_TAG, alertNotifierFromDelivery, createConsoleInboxChannel, createDelivery, createEmailChannel, createHttpHumanLayerClient, createHumanLayerChannel, createLogMailTransport, ownerNotifierFromDelivery, parseApprovalReply, type Delivery, type DeliveryChannel, type DeliveryMessage, type DeliveryOptions, type DeliveryResult, type HumanLayerClient, type MailMessage, type MailTransport, type OwnerAlertLike, type OwnerNoticeLike, type ParsedApprovalReply } from "./delivery.ts";
export { APPROVAL_MIGRATION_FILES, APPROVAL_TABLE_SPECS } from "./tables.ts";
