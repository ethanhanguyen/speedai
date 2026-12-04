# `@speedai/scan-rubric`

The Ground Truth Review's IP core: question set, Zod schemas, deterministic
scoring, and the Decision Document model. Pure TypeScript — no I/O, no models,
no chatbot. Identical answers always produce an identical document.

## Modules

- `schema.ts` — the question set as Zod schemas (the wire format and the source of `docs/scan-rubric.md`)
- `questions.ts` — question declarations the wizard renders (one source for wizard + rubric doc)
- `scoring.ts` — triage verdict (fit / partial / not-yet) and the per-workflow Defensibility Score (five dimensions, 0–4 each, derivation stated in prose)
- `document.ts` — the Decision Document: Hours & Risk Map, Defensibility Score, what-stays-human register, go/no-go frame with stated method + caps
- `taxonomy.ts` — the pinned baseline metric taxonomy shared with pilot measurement, and the stated constants (48-week annualization, defensibility caps)

## Invariants

- Deterministic by construction — no model calls anywhere in this package.
- No number appears in an output document that wasn't given by the client or
  derived by a stated rule from what they gave.
- `measuredResults` stays empty until a real, sourced measurement exists (Phase E).
