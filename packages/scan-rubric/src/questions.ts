// The question set, declared once: the wizard renders it, the schemas validate
// it, the published rubric (docs/scan-rubric.md) describes it. One source.
import {
  AUTHORITY,
  CONSEQUENCE,
  ERROR_COST,
  ERROR_DETECTION,
  INDUSTRIES,
  REVERSIBILITY,
  RULES_STATE,
} from "./schema.ts";

export interface QuestionOption {
  readonly value: string;
  readonly label: string;
  readonly help?: string;
}

export interface QuestionDef {
  readonly id: string;
  readonly prompt: string;
  readonly help: string;
  readonly kind: "single-choice" | "number" | "text";
  readonly options?: readonly QuestionOption[];
  /** Bounds copied from the Zod schema — the wizard renders what the backend enforces. */
  readonly min?: number;
  readonly max?: number;
  readonly maxLength?: number;
}

export const TRIAGE_QUESTIONS: readonly QuestionDef[] = [
  q("industry", "What kind of practice is this?", "The scan never asks for names — firm size and field shape the rules, nothing else.", {
    kind: "single-choice",
    options: INDUSTRIES.map((value) => ({ value, label: label(value) })),
  }),
  q("workflowName", "Name the workflow you came here about.", "One line, your words — e.g. \"intake for new matters\". No documents needed.", { kind: "text", maxLength: 120 }),
  q("weeklyHours", "Roughly how many staff hours does it consume per week?", "A guess is fine — the diagnosis stage counts properly.", { kind: "number" }),
  q(
    "consequence",
    "When this workflow produces an output, does it bind anyone?",
    "Binding = files, filings, money, client commitments. Advisory = internal drafts and recommendations.",
    { kind: "single-choice", options: CONSEQUENCE.map((value) => ({ value, label: label(value) })) },
  ),
  q("rules", "How much of the decision logic exists as written rules?", "A checklist a new hire could follow counts. What lives only in someone's head doesn't.", {
    kind: "single-choice",
    options: RULES_STATE.map((value) => ({ value, label: label(value) })),
  }),
  q("authority", "Who is allowed to make the judgment calls?", "This determines what may ever be automated — and what must stay human.", {
    kind: "single-choice",
    options: AUTHORITY.map((value) => ({ value, label: label(value) })),
  }),
] as const;

export const DIAGNOSIS_QUESTIONS: readonly QuestionDef[] = [
  q("trigger", "What starts a case?", "The event that puts work in motion — an email, a filing, a call.", { kind: "text", maxLength: 500 }),
  q("steps", "How many distinct steps does a person perform?", "Count with a recent case if you can. Range: 1–100.", { kind: "number", min: 1, max: 100 }),
  q("volumePerWeek", "How many cases per week?", "Average over a normal month.", { kind: "number", min: 0, max: 100_000 }),
  q("minutesPerCase", "How many minutes does a typical case take?", "Hands-on time, end to end.", { kind: "number", min: 1, max: 600 }),
  q("errorCost", "What does a wrong output cost?", "Severity of the worst realistic outcome of one bad output.", {
    kind: "single-choice",
    options: ERROR_COST.map((value) => ({ value, label: label(value) })),
  }),
  q("rulesWritable", "If you handed this to someone competent tomorrow, how much is written down?", "Same scale as the triage — per this workflow.", {
    kind: "single-choice",
    options: RULES_STATE.map((value) => ({ value, label: label(value) })),
  }),
  q("systemOfRecord", "Where do the inputs and outputs live?", "Email, practice management system, spreadsheets — name it in a few words.", { kind: "text", maxLength: 200 }),
  q("errorDetection", "How does a wrong output get caught?", "The honest answer drives the whole error-detection dimension.", {
    kind: "single-choice",
    options: ERROR_DETECTION.map((value) => ({ value, label: label(value) })),
  }),
  q("reversibility", "If an output is wrong, how hard is it to undo?", "Easily = re-run or revert; never = the client/court/regulator already has it.", {
    kind: "single-choice",
    options: REVERSIBILITY.map((value) => ({ value, label: label(value) })),
  }),
] as const;

function q(id: string, prompt: string, help: string, extra: { kind: QuestionDef["kind"]; options?: readonly QuestionOption[]; min?: number; max?: number; maxLength?: number }): QuestionDef {
  return { id, prompt, help, ...extra };
}

function label(value: string): string {
  return value.replaceAll("-", " ");
}
