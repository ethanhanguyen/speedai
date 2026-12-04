// The baseline taxonomy (pinned at Phase A): the scan and the pilot measure the
// same things, in the same units, so scan data flows into pilot measurement
// untouched. A metric here is a definition + unit + collection method — never a
// claimed number. "Measured results" sections may only cite metrics from this
// taxonomy, and only once a real measurement source exists (Phase E).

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
