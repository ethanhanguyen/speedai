// The stated constants of the Ground Truth Review rubric. Everything the
// published document quotes as a number lives here — one home, exported,
// test-pinned, and regenerable into docs/scan-rubric.md.
//
// Invariant-3 exemption, stated: these are PUBLISHED RUBRIC CONSTANTS — part of
// the product's stated method, not environment tuning. Making them
// config-overridable would break the published-determinism claim ("identical
// answers always produce an identical document"), which is why they live in
// code beside the scoring that consumes them. Environment-specific values
// (ports, mailboxes, secrets) stay in packages/config as the config rules require.

export interface TaxonomyMetric {
  readonly id: string;
  readonly definition: string;
  readonly unit: string;
  /** How the number is produced — stated wherever the number appears. */
  readonly collection: "client-reported" | "instrumented";
}

export const MEASUREMENT_TAXONOMY: readonly TaxonomyMetric[] = [
  {
    id: "hours_returned",
    definition: "Staff hours per week the workflow consumed before automation minus after, averaged over the pilot window.",
    unit: "hours/week",
    collection: "instrumented",
  },
  {
    id: "error_rate",
    definition: "Share of workflow outputs requiring correction, caught at any point before or after delivery.",
    unit: "% of outputs",
    collection: "instrumented",
  },
  {
    id: "cycle_time",
    definition: "Elapsed time from workflow trigger to completed output.",
    unit: "hours (median)",
    collection: "instrumented",
  },
  {
    id: "touch_count",
    definition: "Number of distinct people who handle a case from trigger to completion.",
    unit: "people per case",
    collection: "instrumented",
  },
  {
    id: "rework_count",
    definition: "Number of cases that re-enter the workflow after an initial completion.",
    unit: "cases per week",
    collection: "instrumented",
  },
] as const;

/** Weeks per year used to annualize hours — a stated constant, not a hidden one. */
export const ANNUALIZATION_WEEKS = 48;

/** Defensibility cap: below this total (out of 20) no pilot is recommended. */
export const DEFENSIBILITY_PILOT_MINIMUM = 10;

/** Defensibility at or above this total is automatable-now territory. */
export const DEFENSIBILITY_AUTOMATE_MINIMUM = 16;

/**
 * The rubric's semantic version. Bump on any change to questions, weights,
 * bands, or caps — a stamped document must stay reproducible against the
 * rubric that produced it.
 */
export const RUBRIC_VERSION = "1.1.0";

/**
 * Stage-1 triage weights — design values, stated in the published rubric.
 * Validated only by the outcome loop: until consented outcome data exists,
 * these are hypotheses the sensitivity analysis makes explicit, not facts.
 */
export const TRIAGE_WEIGHTS = {
  /** Written rules carry half the fit signal. */
  rulesPoints: { none: 0, partial: 10, most: 20 },
  authorityPoints: { "rules-decide": 20, "human-exceptions": 10, "human-always": 0 },
  consequencePoints: { advisory: 15, binding: 5 },
} as const;

/** Weekly-hours bands, highest first — a guess still earns its band. */
export const TRIAGE_HOURS_BANDS: readonly { readonly minHours: number; readonly points: number }[] = [
  { minHours: 20, points: 15 },
  { minHours: 5, points: 8 },
];

/** Hours/week below every band — the floor for a workflow barely worth naming. */
export const TRIAGE_HOURS_FLOOR = 3;

/** Fit score at or above this is a `fit` verdict. */
export const TRIAGE_FIT_MIN = 65;

/** Fit score at or above this (and below TRIAGE_FIT_MIN) is `partial`. */
export const TRIAGE_PARTIAL_MIN = 40;

/** Step-count gate bands, tightest first — more unreviewed steps, lower gate coverage. */
export const STEPS_GATE_BANDS: readonly { readonly maxSteps: number; readonly score: number }[] = [
  { maxSteps: 5, score: 4 },
  { maxSteps: 10, score: 3 },
  { maxSteps: 20, score: 2 },
];

/** Steps beyond every band — the floor score for an unmeasurable workflow. */
export const STEPS_GATE_FLOOR = 1;

/** A go/no-go gate is named for every dimension scoring at or below this. */
export const GATE_FLAG_MAX = 2;

/**
 * Hours & Risk plausibility: a single workflow whose client-reported math
 * implies more than this many hours/week trips a review finding — the document
 * still shows the number (it is the client's own figure), the review pass asks
 * about it. Never silently corrected.
 */
export const HOURS_PLAUSIBILITY_WEEKLY = 60;

/**
 * System-of-record answers that name a medium rather than a system —
 * "email" or "spreadsheets" cannot trace an output to a rule the way a
 * practice-management system can. Substring match, case-insensitive.
 */
export const GENERIC_SOR_VALUES: readonly string[] = [
  "email",
  "e-mail",
  "spreadsheet",
  "excel",
  "paper",
  "verbal",
  "in someone's head",
  "chat",
];

/**
 * Consent-gated event banding: the fit score ships to analytics only as
 * floor(score / this) — a band index, never the raw guess.
 */
export const FIT_BAND_SIZE = 25;
