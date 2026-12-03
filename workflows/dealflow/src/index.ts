// workflows/dealflow — the VC deal-flow triage pack (M5a). Public surface only;
// everything here is built on the SDK without modifying it (the seam proof).
import type { Grader } from "@speedai/quality";
import {
  decisionGrader,
  deckExtractionGrader,
  inconsistencyGrader,
  memoPresentGrader,
  missingDataAskGrader,
  outreachApprovalGrader,
  outreachExecutedGrader,
  scoreGrader,
  trajectoryGrader,
  verdictGrader,
} from "./graders.ts";
export { DealflowConfigSchema, SCORE_SCALE, TRIAGE_DECISIONS, TRIAGE_VERDICTS, defaultDealflowConfig, loadDealflowConfig, type DealflowConfig, type Decision, type Verdict } from "./config.ts";
export { classifyFit, decideTriage, detectInconsistency, detectMissingFields, mergeFields, parseFields, scoreLead, type Classification, type Inconsistency, type LeadFields, type Score } from "./rules.ts";
export { MockDealSource, MockMailbox, type DealSource, type LeadAttachment, type LeadMessage, type MailboxMessage } from "./lead.ts";
export { buildDeckPdf } from "./pdf.ts";
export { ClassificationSchema, InconsistencySchema, LEAD_REF_SCHEMA, MemoSchema, OutreachSchema, ScoreSchema, createDealflowWorkflow, type DealflowState, type DealflowDeps, type LeadRef, type Memo, type Outreach } from "./workflow.ts";
export { createNaiveBaselineWorkflow } from "./baseline.ts";
export { decisionGrader, deckExtractionGrader, inconsistencyGrader, memoPresentGrader, missingDataAskGrader, outreachApprovalGrader, outreachExecutedGrader, scoreGrader, trajectoryGrader, verdictGrader } from "./graders.ts";
export { dealflowScenarios } from "./scenarios.ts";
export { createDealflowApp, type DealflowApp, type DealflowAppOptions } from "./runtime.ts";

/** The pack grader set in harness order — what the harness and tests consume. */
export function dealflowGraders(): Grader[] {
  return [
    decisionGrader("triage-decision"),
    verdictGrader("thesis-verdict"),
    scoreGrader("score-accuracy"),
    inconsistencyGrader("inconsistency-flag"),
    trajectoryGrader("dealflow-trajectory"),
    missingDataAskGrader("missing-data-ask"),
    memoPresentGrader("memo-present"),
    deckExtractionGrader("deck-extraction"),
    outreachApprovalGrader("outreach-approval"),
    outreachExecutedGrader("outreach-executed"),
  ];
}
