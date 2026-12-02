// Public surface of the inbox reference app. Everything a later milestone
// (approval gateway M2a, quality harness M3, connect M4) consumes comes from here.
export { loadInboxConfig, InboxConfigSchema, TRIAGE_LABELS, TriageLabelSchema, type InboxConfig, type TriageLabel } from "./config.ts";
export { classifyByRules, type RuleClassification } from "./classify.ts";
export { createInboxApp, type InboxApp, type InboxAppOptions } from "./app.ts";
export { createInboxRunner, type InboxWorkflows } from "./dispatch.ts";
export { MockEmailAdapter } from "./mockEmailAdapter.ts";
export { seedInbox } from "./fixtures.ts";
export type { EmailAdapter, EmailMessage } from "./email.ts";
export { createTriageWorkflow, ClassificationSchema, EmailRefSchema, parseLabel, ReplyDraftSchema, type Classification, type EmailRef, type ReplyDraft, type TriageState } from "./triage.ts";
export { createDigestWorkflow, DigestCountsSchema, type DigestCounts, type DigestState } from "./digest.ts";
export { buildRunHistory, RunHistorySchema, writeRunHistory, type RunHistory } from "./runHistory.ts";
