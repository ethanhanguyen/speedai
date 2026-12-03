// workflows/contracts — the legal first-pass review pack (M5b). Public surface
// only; everything here is built on the SDK without modifying it (the seam proof).
import type { Grader } from "@speedai/quality";
import { decisionGrader, flagTierGraders, markupSuggestionsGrader, missingInfoAskGrader, routingApprovalGrader, routingExecutedGrader, trajectoryGrader } from "./graders.ts";
export { ContractsConfigSchema, ROUTE_DECISIONS, TIER_VALUES, defaultContractsConfig, loadContractsConfig, type ClausePolicy, type ClauseRule, type ContractsConfig, type Decision, type Tier } from "./config.ts";
export { buildReviewPackage, clauseBody, decideRouting, detectMissingDocFields, flagClauses, markupFor, mergeDocFields, parseAmountUsd, parseDocFields, parseDurationDays, worstSeverity, type Flag, type Markup } from "./rules.ts";
export { MockContractSource, MockMailbox, type ContractAttachment, type ContractMessage, type ContractSource, type MailboxMessage } from "./contract.ts";
export { buildContractPdf } from "./pdf.ts";
export { FlagSchema, MarkupSchema, RouteRequestSchema, CONTRACT_REF_SCHEMA, createRouteContractTool, type ContractsState, type ContractsDeps, type ContractRef, type RouteRequest } from "./workflow.ts";
export { createNaiveBaselineWorkflow } from "./baseline.ts";
export { decisionGrader, flagTierGrader, flagTierGraders, markupSuggestionsGrader, missingInfoAskGrader, routingApprovalGrader, routingExecutedGrader, trajectoryGrader } from "./graders.ts";export { contractsScenarios } from "./scenarios.ts";
export { createContractsApp, type ContractsApp, type ContractsAppOptions } from "./runtime.ts";

/** The pack grader set in harness order — what the harness and tests consume. */
export function contractsGraders(): Grader[] {
  return [
    decisionGrader("contract-decision"),
    ...flagTierGraders(),
    trajectoryGrader("contracts-trajectory"),
    missingInfoAskGrader("missing-info-ask"),
    markupSuggestionsGrader("markup-suggestions"),
    routingApprovalGrader("routing-approval"),
    routingExecutedGrader("routing-executed"),
  ];
}
