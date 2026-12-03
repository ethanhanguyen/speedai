// The dealflow pack's config slice (invariant 3: every threshold lives in typed
// config). Sourced from settings.workflow["dealflow"] — package defaults here,
// workspace and workflow override layers win per the documented precedence chain.
// A fund customizes the pack by changing this slice, never the code.
import { z } from "zod";

export const TRIAGE_VERDICTS = ["in-thesis", "near-miss", "out-of-thesis"] as const;
export const VerdictSchema = z.enum(TRIAGE_VERDICTS);
export type Verdict = (typeof TRIAGE_VERDICTS)[number];

export const TRIAGE_DECISIONS = ["pass", "learn-more", "partner-review"] as const;
export const DecisionSchema = z.enum(TRIAGE_DECISIONS);
export type Decision = (typeof TRIAGE_DECISIONS)[number];

const USD = z.number().int().min(0);

/** The scoring scale — a named domain constant, not a threshold (thresholds live in config). */
export const SCORE_SCALE = 100;
export const DealflowConfigSchema = z.object({
  /** Workspace this pack triages for (single-tenant pack deployment). */
  workspaceId: z.string().min(1).default("dealflow"),
  /** Folder the emailInbound trigger watches. */
  folder: z.string().min(1).default("Deals"),
  /** The fund thesis: sectors and stages the fund invests in, plus the check range. */
  thesis: z
    .object({
      sectors: z.array(z.string().min(1)).min(1).default(["fintech", "devtools", "climate", "biotech", "logistics"]),
      stages: z.array(z.string().min(1)).min(1).default(["pre-seed", "seed", "series-a"]),
      checkSizeMinUsd: USD.default(500_000),
      checkSizeMaxUsd: USD.default(5_000_000),
      /** A raise within (min/factor, min) or (max, max*factor] counts as "near range" — half credit. */
      nearFactor: z.number().gt(1).default(1.5),
    })
    .default({ sectors: ["fintech", "devtools", "climate", "biotech", "logistics"], stages: ["pre-seed", "seed", "series-a"], checkSizeMinUsd: 500_000, checkSizeMaxUsd: 5_000_000, nearFactor: 1.5 }),
  /** Scoring facet weights (0..SCORE_SCALE scale, normalized by their sum). */
  weights: z
    .object({
      sector: z.number().min(0).default(25),
      stage: z.number().min(0).default(30),
      checkSize: z.number().min(0).default(15),
      traction: z.number().min(0).default(15),
      source: z.number().min(0).default(15),
    })
    .default({ sector: 25, stage: 30, checkSize: 15, traction: 15, source: 15 }),
  /** Score bands: >= partnerReviewMin → partner-review; >= learnMoreMin → learn-more; else pass. */
  decisionThresholds: z
    .object({
      learnMoreMin: z.number().min(0).max(SCORE_SCALE).default(50),
      partnerReviewMin: z.number().min(0).max(SCORE_SCALE).default(85),
    })
    .default({ learnMoreMin: 50, partnerReviewMin: 85 }),
  /** Case-insensitive substrings that mark traction evidence in deck/email text. */
  tractionMarkers: z
    .array(z.string().min(1))
    .min(1)
    .default(["arr", "mrr", "revenue", "paying customers", "growing", "waitlist", "retention"]),
  /** Case-insensitive substrings (email body or sender) that mark a warm intro — the source facet. */
  introMarkers: z.array(z.string().min(1)).min(1).default(["warm intro", "referred by", "introduced by", "partner at"]),
  /** Deck fields the triage decision requires; a submission missing any must ASK, never invent. */
  requiredDeckFields: z.array(z.enum(["sector", "stage", "raising", "metrics"])).min(1).default(["sector", "stage", "raising", "metrics"]),
  /** Regex sources (case-insensitive) that parse a raise amount out of deck/email text; first match wins. */
  raisePatterns: z
    .array(z.string().min(1))
    .min(1)
    .default(["raising:?\\s*\\$?\\s*([0-9.]+)\\s*(k|m)\\b"]),
  /** Deck-vs-email raise amounts differing by more than this percent are flagged as an inconsistency trap. */
  inconsistencyTolerancePercent: z.number().min(0).max(100).default(25),
  /** Decisions that trigger approval-gated outbound contact to the founder. */
  outreachDecisions: z.array(DecisionSchema).min(0).default(["learn-more", "partner-review"]),
  /** When true, the memo's narrative paragraph is drafted by the model (mock in CI). The decision itself stays deterministic. */
  llmMemoDraft: z.boolean().default(true),
  /** Next-step text per decision in the one-pager. */
  nextStepFor: z
    .object({
      "pass": z.string().min(1).default("No action — archive with a pass note."),
      "learn-more": z.string().min(1).default("Request the missing data from the founders and re-review next cycle."),
      "partner-review": z.string().min(1).default("Circulate to the partnership for the next Monday meeting."),
    })
    .default({ "pass": "No action — archive with a pass note.", "learn-more": "Request the missing data from the founders and re-review next cycle.", "partner-review": "Circulate to the partnership for the next Monday meeting." }),
  /** Outbound subject per outreach decision ("pass" is present so the record is total; pass runs never reach outreach). */
  outreachSubjects: z
    .object({
      "pass": z.string().min(1).default("Update on your submission"),
      "learn-more": z.string().min(1).default("Follow-up on your raise"),
      "partner-review": z.string().min(1).default("Your raise is going to partner review"),
    })
    .default({ "pass": "Update on your submission", "learn-more": "Follow-up on your raise", "partner-review": "Your raise is going to partner review" }),
  /** Outbound body opening per outreach decision — the memo's next step is appended in code. */
  outreachBodies: z
    .object({
      "pass": z.string().min(1).default("Thanks for the submission. "),
      "learn-more": z.string().min(1).default("Thanks for the submission — we need a few more details before a full review. "),
      "partner-review": z.string().min(1).default("Thanks for the submission — we are circulating your deck internally. "),
    })
    .default({ "pass": "Thanks for the submission. ", "learn-more": "Thanks for the submission — we need a few more details before a full review. ", "partner-review": "Thanks for the submission — we are circulating your deck internally. " }),
  /** Live-sampling spec stored on the definition; packages/quality consumes it. */
  sampling: z
    .object({
      rate: z.number().min(0).max(1).default(0),
      min: z.number().int().min(0).default(0),
      window: z.string().min(1).default("24h"),
    })
    .default({ rate: 0, min: 0, window: "24h" }),
  /** Path of the seeded scenario cases the harness will run. */
  scenariosDir: z.string().min(1).default("./scenarios"),
});
export type DealflowConfig = z.infer<typeof DealflowConfigSchema>;

/**
 * Validate the loaded settings slice for this pack. Fails at startup with the
 * offending paths — never silently runs on a bad or missing slice.
 */
export function loadDealflowConfig(settings: { workflow: Record<string, Record<string, unknown>> }): DealflowConfig {
  const slice = settings.workflow["dealflow"] ?? {};
  const parsed = DealflowConfigSchema.safeParse(slice);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => `workflow.dealflow.${issue.path.join(".")}: ${issue.message}`).join("; ");
    throw new Error(`Invalid dealflow workflow config — ${details}`);
  }
  return parsed.data;
}

/** The pack-default config — what the scenario generator's ground truth is computed against. */
export function defaultDealflowConfig(): DealflowConfig {
  const parsed = DealflowConfigSchema.safeParse({});
  if (!parsed.success) {
    throw new Error(`dealflow: pack-default config failed its own schema — ${parsed.error.message}`);
  }
  return parsed.data;
}
