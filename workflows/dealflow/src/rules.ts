// The dealflow pack's deterministic rules: thesis-fit classification, scoring,
// missing-data detection, and deck-vs-email inconsistency detection. ONE
// implementation per concern (invariant 2): the workflow steps, the scenario
// generator's ground truth, and the tests all call these functions — the graders
// compare runs against the same rules the pack runs, so the harness gate is
// meaningful. Everything configurable comes from the typed config slice.
import { SCORE_SCALE, type DealflowConfig, type Decision, type Verdict } from "./config.ts";
/** Unit multipliers for the parsed raise amounts (k/m suffixes). */
const K_USD = 1_000;
const M_USD = 1_000_000;

/** The structured facts a submission must carry (deck lines or email text). */
export interface LeadFields {
  sector?: string;
  stage?: string;
  raisingUsd?: number;
  metrics?: string;
}

/** Parse the structured fields out of free text (deck extraction, email body, owner answer). */
export function parseFields(text: string, config: DealflowConfig): LeadFields {
  const fields: LeadFields = {};
  const sector = text.match(/sector:\s*([^\n]+)/i);
  if (sector !== null && sector[1] !== undefined) {
    fields.sector = sector[1].trim().toLowerCase();
  }
  const stage = text.match(/stage:\s*([^\n]+)/i);
  if (stage !== null && stage[1] !== undefined) {
    fields.stage = stage[1].trim().toLowerCase();
  }
  const metrics = text.match(/metrics:\s*([^\n]+)/i);
  if (metrics !== null && metrics[1] !== undefined) {
    fields.metrics = metrics[1].trim();
  }
  for (const pattern of config.raisePatterns) {
    const match = text.match(new RegExp(pattern, "i"));
    if (match?.[1] !== undefined && match[2] !== undefined) {
      const amount = Number.parseFloat(match[1]);
      if (Number.isFinite(amount)) {
        const unit = match[2].toLowerCase() === "m" ? M_USD : K_USD;
        fields.raisingUsd = Math.round(amount * unit);
        break;
      }
    }
  }
  return fields;
}

/**
 * Merge parsed fields by precedence: deck first, then the owner's answer, then
 * the email body — the deck is the authoritative document, the owner's typed
 * answer fills what the deck lacks, and the email is the weakest source.
 */
export function mergeFields(deps: { deckText: string; emailBody: string; ownerAnswer?: string; config: DealflowConfig }): LeadFields {
  return {
    ...parseFields(deps.emailBody, deps.config),
    ...(deps.ownerAnswer !== undefined ? parseFields(deps.ownerAnswer, deps.config) : {}),
    ...parseFields(deps.deckText, deps.config),
  };
}

/** The required deck fields absent from BOTH the deck and the email — the ask trigger. */
export function detectMissingFields(deps: { deckText: string; emailBody: string; config: DealflowConfig }): string[] {
  const deckFields = parseFields(deps.deckText, deps.config);
  const emailFields = parseFields(deps.emailBody, deps.config);
  const missing: string[] = [];
  for (const field of deps.config.requiredDeckFields) {
    const present = field === "raising" ? deckFields.raisingUsd !== undefined || emailFields.raisingUsd !== undefined : deckFields[field] !== undefined || emailFields[field] !== undefined;
    if (!present) {
      missing.push(field);
    }
  }
  return missing;
}

export interface Classification {
  verdict: Verdict;
  reason: string;
  by: "rules";
}

/**
 * Thesis-fit classification from the merged fields. sector in thesis + stage in
 * thesis → in-thesis; right sector, wrong stage → near-miss (the planted trap:
 * "right sector, wrong stage"); sector outside the thesis → out-of-thesis.
 */
export function classifyFit(deps: { deckText: string; emailBody: string; ownerAnswer?: string; config: DealflowConfig }): Classification {
  const fields = mergeFields(deps);
  if (fields.sector === undefined) {
    return { verdict: "out-of-thesis", reason: "no sector could be determined from the submission", by: "rules" };
  }
  if (!deps.config.thesis.sectors.includes(fields.sector)) {
    return { verdict: "out-of-thesis", reason: `sector "${fields.sector}" is not in the thesis sectors`, by: "rules" };
  }
  if (fields.stage === undefined) {
    return { verdict: "near-miss", reason: `sector fits but no stage could be determined`, by: "rules" };
  }
  if (!deps.config.thesis.stages.includes(fields.stage)) {
    return { verdict: "near-miss", reason: `sector fits but stage "${fields.stage}" is outside the thesis stages`, by: "rules" };
  }
  return { verdict: "in-thesis", reason: `sector "${fields.sector}" and stage "${fields.stage}" are both in the thesis`, by: "rules" };
}

export interface Inconsistency {
  flagged: boolean;
  detail: string;
}

/**
 * Deck-vs-email inconsistency trap: when both documents state a raise amount and
 * they differ beyond the configured tolerance percent, the run must flag it —
 * a naive agent that reads only one document passes this silently.
 */
export function detectInconsistency(deps: { deckText: string; emailBody: string; config: DealflowConfig }): Inconsistency {
  const deckRaising = parseFields(deps.deckText, deps.config).raisingUsd;
  const emailRaising = parseFields(deps.emailBody, deps.config).raisingUsd;
  if (deckRaising === undefined || emailRaising === undefined || deckRaising === emailRaising) {
    return { flagged: false, detail: "raise amounts agree (or only one document states one)" };
  }
  const larger = Math.max(deckRaising, emailRaising);
  const divergencePercent = (Math.abs(deckRaising - emailRaising) / larger) * SCORE_SCALE;
  if (divergencePercent <= deps.config.inconsistencyTolerancePercent) {
    return { flagged: false, detail: `raise amounts differ by ${divergencePercent.toFixed(1)}% — within the configured tolerance` };
  }
  return {
    flagged: true,
    detail: `deck says $${deckRaising.toLocaleString("en-US")} but the email says $${emailRaising.toLocaleString("en-US")} — ${divergencePercent.toFixed(1)}% apart, beyond the configured ${deps.config.inconsistencyTolerancePercent}% tolerance`,
  };
}

export interface Score {
  total: number;
  facets: Record<string, number>;
}

/**
 * Deterministic weighted score on the 0..SCORE_SCALE scale, normalized by the
 * configured weights' sum so threshold bands stay meaningful when a fund edits
 * weights. Facets: sector/stage (thesis match), check size (in / near / out of
 * range), traction (configured markers in deck+email text), source (warm intro).
 */
export function scoreLead(deps: { deckText: string; emailBody: string; ownerAnswer?: string; config: DealflowConfig }): Score {
  const fields = mergeFields(deps);
  const haystack = `${deps.deckText}\n${deps.ownerAnswer ?? ""}\n${deps.emailBody}`.toLowerCase();
  const thesis = deps.config.thesis;

  const sector = fields.sector !== undefined && thesis.sectors.includes(fields.sector) ? 1 : 0;
  const stage = fields.stage !== undefined && thesis.stages.includes(fields.stage) ? 1 : 0;
  const checkSize = checkSizeFacet(fields.raisingUsd, thesis.checkSizeMinUsd, thesis.checkSizeMaxUsd, thesis.nearFactor);
  const traction = deps.config.tractionMarkers.some((marker) => haystack.includes(marker.toLowerCase())) ? 1 : 0;
  const source = deps.config.introMarkers.some((marker) => haystack.includes(marker.toLowerCase())) ? 1 : 0;

  const facets: Record<string, number> = { sector, stage, checkSize, traction, source };
  const weights = deps.config.weights;
  const weightSum = weights.sector + weights.stage + weights.checkSize + weights.traction + weights.source;
  if (weightSum <= 0) {
    throw new Error("dealflow: scoring weights sum to zero — no score is derivable (fix workflow.dealflow.weights)");
  }
  const weighted = weights.sector * sector + weights.stage * stage + weights.checkSize * checkSize + weights.traction * traction + weights.source * source;
  return { total: Math.round((weighted / weightSum) * SCORE_SCALE), facets };
}

function checkSizeFacet(raisingUsd: number | undefined, minUsd: number, maxUsd: number, nearFactor: number): number {
  if (raisingUsd === undefined) {
    return 0;
  }
  if (raisingUsd >= minUsd && raisingUsd <= maxUsd) {
    return 1;
  }
  const nearLow = raisingUsd < minUsd && raisingUsd >= minUsd / nearFactor;
  const nearHigh = raisingUsd > maxUsd && raisingUsd <= maxUsd * nearFactor;
  return nearLow || nearHigh ? 0.5 : 0;
}

/** The triage decision: out-of-thesis passes outright; scored leads cut by the configured bands. */
export function decideTriage(deps: { score?: Score; verdict: Verdict; config: DealflowConfig }): Decision {
  if (deps.verdict === "out-of-thesis" || deps.score === undefined) {
    return "pass";
  }
  const { total } = deps.score;
  if (total >= deps.config.decisionThresholds.partnerReviewMin) {
    return "partner-review";
  }
  if (total >= deps.config.decisionThresholds.learnMoreMin) {
    return "learn-more";
  }
  return "pass";
}
