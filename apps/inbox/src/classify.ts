// Deterministic triage rules — they run FIRST on every email; the LLM classifier
// only sees what the rules could not decide (and only when config enables it).
// All patterns come from config (invariant 3); matching is case-insensitive.
import type { InboxConfig, TriageLabel } from "./config.ts";
import type { EmailMessage } from "./email.ts";

export interface RuleClassification {
  label: TriageLabel;
  reason: string;
}

function containsAny(haystack: string, needles: readonly string[]): string | null {
  const lower = haystack.toLowerCase();
  for (const needle of needles) {
    if (lower.includes(needle.toLowerCase())) {
      return needle;
    }
  }
  return null;
}

/**
 * Detects an action-needed email that asks for information we do not have: the
 * run must ask the owner instead of inventing an answer (the M3.5 askHuman
 * branch). Returns the matched marker, or null.
 */
export function detectMissingInfo(message: EmailMessage, config: Pick<InboxConfig, "missingInfoMarkers">): string | null {
  return containsAny(message.body, config.missingInfoMarkers);
}

/**
 * Rules in precedence order: urgent → noise → action-needed → fyi.
 * Returns null when nothing matched (inconclusive — the caller decides the next
 * step: LLM or the configured fallback label). The matched pattern is kept as the
 * reason so every classification is explainable.
 */
export function classifyByRules(message: EmailMessage, config: Pick<InboxConfig, "urgentKeywords" | "actionPhrases" | "fyiMarkers" | "noisePatterns">): RuleClassification | null {
  const text = `${message.subject}\n${message.body}`;
  const sender = message.from;

  const urgent = containsAny(text, config.urgentKeywords);
  if (urgent !== null) {
    return { label: "urgent", reason: `matched urgent keyword "${urgent}"` };
  }

  const noiseSender = containsAny(sender, config.noisePatterns);
  const noiseSubject = containsAny(message.subject, config.noisePatterns);
  if (noiseSender !== null || noiseSubject !== null) {
    return { label: "noise", reason: noiseSender !== null ? `sender matched noise pattern "${noiseSender}"` : `subject matched noise pattern "${noiseSubject}"` };
  }

  const action = containsAny(text, config.actionPhrases);
  if (action !== null) {
    return { label: "action-needed", reason: `matched action phrase "${action}"` };
  }

  const fyi = containsAny(text, config.fyiMarkers);
  if (fyi !== null) {
    return { label: "fyi", reason: `matched fyi marker "${fyi}"` };
  }

  return null;
}
