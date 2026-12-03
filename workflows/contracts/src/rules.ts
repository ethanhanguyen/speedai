// The contracts pack's deterministic rules: document-field parsing, clause
// location, flagging by severity tier, markup suggestions, and the routing
// decision. ONE implementation per concern (invariant 2): the workflow steps,
// the scenario generator's ground truth, and the tests all call these functions
// — the graders compare runs against the same rules the pack runs, so the
// harness gate is meaningful. Everything configurable comes from the typed
// config slice (invariant 3).
import type { ClauseRule, ContractsConfig, Decision, Tier } from "./config.ts";

/** Unit multipliers for parsed dollar amounts (k/m suffixes) and durations. */
const K_USD = 1_000;
const M_USD = 1_000_000;
const DAYS_PER_MONTH = 30;
const DAYS_PER_YEAR = 365;

/** The structured header facts a contract must carry (doc lines or email text). */
export function parseDocFields(text: string, config: ContractsConfig): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const [field, pattern] of Object.entries(config.docFieldPatterns)) {
    const match = text.match(new RegExp(pattern, "i"));
    if (match?.[1] !== undefined) {
      fields[field] = match[1].trim();
    }
  }
  return fields;
}

/**
 * Merge parsed fields by precedence: document first, then the owner's typed
 * answer, then the transmittal email — the contract is the authoritative
 * document, the owner's answer fills what the document lacks, the email is the
 * weakest source.
 */
export function mergeDocFields(deps: { docText: string; emailBody: string; ownerAnswer?: string; config: ContractsConfig }): Record<string, string> {
  return {
    ...parseDocFields(deps.emailBody, deps.config),
    ...(deps.ownerAnswer !== undefined ? parseDocFields(deps.ownerAnswer, deps.config) : {}),
    ...parseDocFields(deps.docText, deps.config),
  };
}

/** The required header fields absent from BOTH the document and the email — the ask trigger. */
export function detectMissingDocFields(deps: { docText: string; emailBody: string; config: ContractsConfig }): string[] {
  const docFields = parseDocFields(deps.docText, deps.config);
  const emailFields = parseDocFields(deps.emailBody, deps.config);
  return Object.keys(deps.config.docFieldPatterns).filter((field) => docFields[field] === undefined && emailFields[field] === undefined);
}

/**
 * Locate a clause's body: the text between the first line carrying the rule's
 * section pattern and the next line carrying a DIFFERENT rule's pattern (or the
 * end of the document). This needs no generic heading grammar — each rule's
 * pattern is distinctive, and loadContractsConfig rejects two rules claiming the
 * same pattern.
 */
export function clauseBody(deps: { docText: string; rule: ClauseRule; rules: readonly ClauseRule[] }): string | null {
  const lines = deps.docText.split("\n");
  const start = lines.findIndex((line) => line.toLowerCase().includes(deps.rule.sectionPattern.toLowerCase()));
  if (start === -1) {
    return null;
  }
  const others = deps.rules.filter((candidate) => candidate.id !== deps.rule.id);
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (line === undefined) {
      break;
    }
    if (others.some((candidate) => line.toLowerCase().includes(candidate.sectionPattern.toLowerCase()))) {
      return lines.slice(start + 1, index).join("\n");
    }
  }
  return lines.slice(start + 1).join("\n");
}

export interface Flag {
  ruleId: string;
  label: string;
  severity: Tier;
  detail: string;
}

/** A stated dollar amount in a clause body, parsed from "$1,000,000" / "$1.5M" / "$800k" shapes. */
export function parseAmountUsd(text: string): number | undefined {
  const match = text.match(/\$\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*(k|m|million|thousand)?\b/i);
  if (match === null || match[1] === undefined) {
    return undefined;
  }
  const amount = Number.parseFloat(match[1].replace(/,/g, ""));
  if (!Number.isFinite(amount)) {
    return undefined;
  }
  const suffix = match[2]?.toLowerCase();
  const unit = suffix === "m" || suffix === "million" ? M_USD : suffix === "k" || suffix === "thousand" ? K_USD : 1;
  return Math.round(amount * unit);
}

/** A stated duration in days, parsed from "N days/months/years" shapes. */
export function parseDurationDays(text: string): number | undefined {
  const match = text.match(/(\d+)\s*(day|month|year)s?\b/i);
  if (match === null || match[1] === undefined) {
    return undefined;
  }
  const count = Number.parseInt(match[1], 10);
  if (!Number.isFinite(count)) {
    return undefined;
  }
  const unit = match[2]?.toLowerCase();
  const days = unit === "year" ? DAYS_PER_YEAR : unit === "month" ? DAYS_PER_MONTH : 1;
  return count * days;
}

const UNLIMITED_PATTERN = /\b(unlimited|uncapped|no limitation|without limitation)\b/i;

/**
 * Flag every clause rule the document violates. Clause bodies are read from the
 * DOCUMENT text only — the transmittal email and the owner's answer carry facts,
 * not contract language. Every violation carries the rule's configured severity
 * (the tier system's source of truth) and a deterministic detail string.
 */
export function flagClauses(deps: { docText: string; config: ContractsConfig }): Flag[] {
  const flags: Flag[] = [];
  for (const rule of deps.config.clauseRules) {
    const body = clauseBody({ docText: deps.docText, rule, rules: deps.config.clauseRules });
    const flag = (detail: string): void => {
      flags.push({ ruleId: rule.id, label: rule.label, severity: rule.severity, detail });
    };
    if (rule.policy.kind === "required") {
      if (body === null) {
        flag(`no "${rule.label}" section found in the document`);
      }
      continue;
    }
    if (rule.policy.kind === "prohibited") {
      if (body !== null) {
        const marker = rule.policy.markers.find((candidate) => body.toLowerCase().includes(candidate.toLowerCase()));
        if (marker !== undefined) {
          flag(`the clause assigns or transfers IP (matched "${marker}") — each party must retain its own IP`);
        }
      }
      continue;
    }
    if (rule.policy.kind === "cap") {
      if (body === null) {
        flag(`no "${rule.label}" section found — liability is uncapped by default`);
        continue;
      }
      if (UNLIMITED_PATTERN.test(body)) {
        flag(`the cap is stated as unlimited — an uncapped exposure`);
        continue;
      }
      const amount = parseAmountUsd(body);
      if (amount === undefined) {
        flag(`no dollar cap stated in the clause — an uncapped exposure`);
        continue;
      }
      if (amount > rule.policy.maxUsd) {
        flag(`cap of $${amount.toLocaleString("en-US")} exceeds the configured maximum of $${rule.policy.maxUsd.toLocaleString("en-US")}`);
      }
      continue;
    }
    // maxDays / minDays: only bounded when the section exists.
    if (body === null) {
      continue;
    }
    const durationDays = parseDurationDays(body);
    if (durationDays === undefined) {
      flag(`no duration stated in the "${rule.label}" clause — the bound is unverifiable`);
      continue;
    }
    if (rule.policy.kind === "maxDays" && durationDays > rule.policy.maxDays) {
      flag(`${String(durationDays)} days exceeds the configured maximum of ${String(rule.policy.maxDays)} days`);
    }
    if (rule.policy.kind === "minDays" && durationDays < rule.policy.minDays) {
      flag(`only ${String(durationDays)} days notice — below the configured minimum of ${String(rule.policy.minDays)} days`);
    }
  }
  return flags;
}

export interface Markup {
  ruleId: string;
  severity: Tier;
  suggestion: string;
}

/** The markup suggestion for one flag: the rule's configured template, plus the finding. */
export function markupFor(flag: Flag, config: ContractsConfig): Markup {
  const rule = config.clauseRules.find((candidate) => candidate.id === flag.ruleId);
  if (rule === undefined) {
    throw new Error(`contracts: flag references unknown rule "${flag.ruleId}" — flags and the clause library diverged`);
  }
  return { ruleId: flag.ruleId, severity: flag.severity, suggestion: `${rule.markup} (finding: ${flag.detail})` };
}

/** The worst severity present in a flag set — null when nothing is flagged. */
export function worstSeverity(flags: readonly Flag[]): Tier | null {
  const order: Record<Tier, number> = { fatal: 2, material: 1, minor: 0 };
  let worst: Tier | null = null;
  for (const flag of flags) {
    if (worst === null || order[flag.severity] > order[worst]) {
      worst = flag.severity;
    }
  }
  return worst;
}

/** The routing decision: any fatal clause → counsel review; any material clause → redline; else clear. */
export function decideRouting(deps: { flags: readonly Flag[]; config: ContractsConfig }): Decision {
  const worst = worstSeverity(deps.flags);
  if (worst === "fatal") {
    return "counsel-review";
  }
  if (worst === "material") {
    return "redline";
  }
  return "clear";
}

/**
 * The review package: the deterministic text the owner approves (the approval
 * request's summary) and the routing email carries. ONE builder for both —
 * the owner sees exactly what the recipient would receive (invariant 4).
 */
export function buildReviewPackage(deps: { contractTitle: string; flags: readonly Flag[]; markups: readonly Markup[] }): string {
  const lines = [`Contract: ${deps.contractTitle}`];
  if (deps.flags.length === 0) {
    lines.push("No clause violations flagged by the pack's rules.");
  }
  for (const flag of deps.flags) {
    lines.push(`[${flag.severity.toUpperCase()}] ${flag.label}: ${flag.detail}`);
  }
  for (const markup of deps.markups) {
    lines.push(`[MARKUP ${markup.severity.toUpperCase()}] ${markup.ruleId}: ${markup.suggestion}`);
  }
  return lines.join("\n");
}
