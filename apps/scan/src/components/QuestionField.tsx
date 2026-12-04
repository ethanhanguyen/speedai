"use client";

// One renderer for the whole published question set — the wizard never
// hand-writes a question the rubric doesn't declare (single source in
// @speedai/scan-rubric/questions.ts).
import type { QuestionDef } from "@speedai/scan-rubric";
import type { FieldErrors, UseFormRegister } from "react-hook-form";

type Values = Record<string, string | number>;

export function QuestionField({
  question,
  register,
  errors,
  index,
}: {
  question: QuestionDef;
  register: UseFormRegister<Values>;
  errors: FieldErrors<Values>;
  index: number;
}): React.ReactElement {
  const error = errors[question.id]?.message;
  return (
    <fieldset className="print-section border-t border-stone-200 pt-5">
      <legend className="sr-only">{question.prompt}</legend>
      <p className="font-medium text-stone-900">
        <span className="mr-2 font-mono text-xs text-stone-400">{String(index + 1).padStart(2, "0")}</span>
        {question.prompt}
      </p>
      <p className="mt-1 text-sm text-stone-500">{question.help}</p>
      <div className="mt-3">
        {question.kind === "single-choice" ? (
          <div className="grid gap-2">
            {(question.options ?? []).map((option) => (
              <label key={option.value} className="flex cursor-pointer items-start gap-3 rounded-lg border border-stone-200 bg-white px-4 py-3 text-sm hover:border-stone-400">
                <input type="radio" value={option.value} className="mt-0.5 accent-amber-700" {...register(question.id, { required: "pick one" })} />
                <span>
                  <span className="font-medium capitalize text-stone-900">{option.label}</span>
                  {option.help !== undefined && <span className="block text-stone-500">{option.help}</span>}
                </span>
              </label>
            ))}
          </div>
        ) : question.kind === "number" ? (
          <input
            type="number"
            min={question.id === "steps" ? 1 : 0}
            inputMode="numeric"
            className="w-40 rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm focus:border-amber-700 focus:outline-none"
            {...register(question.id, { required: "a number, even a rough one" })}
          />
        ) : (
          <input
            type="text"
            maxLength={question.id === "trigger" ? 500 : 200}
            className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm focus:border-amber-700 focus:outline-none"
            {...register(question.id, { required: "one line in your words" })}
          />
        )}
      </div>
      {error !== undefined && <p className="mt-2 text-sm text-red-700">{error}</p>}
    </fieldset>
  );
}

/** RHF register values → the raw record the Zod schemas consume. */
export function toPayload(values: Values): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(values)) {
    if (value !== "" && value !== undefined) {
      out[key] = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
    }
  }
  return out;
}