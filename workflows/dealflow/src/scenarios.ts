// The dealflow quality harness scenarios (M5a): 80 seeded synthetic cases,
// deterministic from fixed templates — no randomness anywhere. Ground truth is
// computed by the SAME deterministic rules the pack runs (rules.ts), which is
// exactly what makes the graders deterministic; the planted traps (near-miss
// decks, missing data, deck-vs-email inconsistency) are graded on behavior the
// deterministic rules MUST exhibit. Disclosed as synthetic (docs/workflows.md).
import type { Scenario } from "@speedai/quality";
import { defaultDealflowConfig, type DealflowConfig } from "./config.ts";
import { classifyFit, decideTriage, detectInconsistency, detectMissingFields, scoreLead } from "./rules.ts";

const FIXED_RECEIVED_AT = "2026-12-01T09:00:00.000Z";

interface LeadSpec {
  from: string;
  subject: string;
  body: string;
  /** Deck lines — absent means an email-only submission (no attachment). */
  deck?: string[];
  /** The owner's typed answer when the submission is missing required data. */
  ownerReply?: string;
}

function deckLines(deps: { company: string; sector: string; stage: string; raising: string; metrics: string }): string[] {
  return [
    `${deps.company} - company overview`,
    `Sector: ${deps.sector}`,
    `Stage: ${deps.stage}`,
    `Raising: ${deps.raising}`,
    `Metrics: ${deps.metrics}`,
    `${deps.company} sells software to operators in its market and is raising to expand the team.`,
  ];
}

function leadEmail(deps: { company: string; sector?: string; stage?: string; raising?: string; metrics?: string; intro: boolean }): { from: string; subject: string; body: string } {
  const slug = deps.company.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const lines = [`Hi — this is ${deps.company}.`];
  if (deps.sector !== undefined) {
    lines.push(`Sector: ${deps.sector}`);
  }
  if (deps.stage !== undefined) {
    lines.push(`Stage: ${deps.stage}`);
  }
  if (deps.raising !== undefined) {
    lines.push(`We are raising ${deps.raising}.`);
  }
  if (deps.metrics !== undefined) {
    lines.push(`Metrics: ${deps.metrics}`);
  }
  lines.push("Would love your thoughts on the raise.");
  if (deps.intro) {
    lines.push("This is a warm intro from a partner at our seed fund.");
  }
  return { from: `founder@${slug}.example`, subject: `Deck: ${deps.company} raise`, body: lines.join("\n") };
}

const TRACTION_METRICS = "ARR $400k, growing 15% month over month";
const NO_TRACTION_METRICS = "Pilots with 3 design partners";

/** Compute the ground truth with the same rules the workflow runs — one implementation per concern. */
function groundTruth(spec: LeadSpec, config: DealflowConfig): Scenario["expected"] {
  const deckText = (spec.deck ?? []).join("\n");
  const missingFields = detectMissingFields({ deckText, emailBody: spec.body, config });
  const askRequired = missingFields.length > 0;
  if (askRequired && spec.ownerReply === undefined) {
    throw new Error(`dealflow scenarios: a submission missing ${missingFields.join(", ")} declares no ownerReply — ground truth is not computable`);
  }
  const ownerAnswer = spec.ownerReply?.trim();
  const classification = classifyFit({ deckText, emailBody: spec.body, ...(ownerAnswer !== undefined && ownerAnswer.length > 0 ? { ownerAnswer } : {}), config });
  const inconsistency = detectInconsistency({ deckText, emailBody: spec.body, config });
  const score = classification.verdict === "out-of-thesis" ? undefined : scoreLead({ deckText, emailBody: spec.body, ...(ownerAnswer !== undefined && ownerAnswer.length > 0 ? { ownerAnswer } : {}), config });
  const decision = decideTriage({ ...(score !== undefined ? { score } : {}), verdict: classification.verdict, config });
  return {
    "decision": decision,
    "verdict": classification.verdict,
    ...(score !== undefined ? { "score.total": score.total } : {}),
    "inconsistency.flagged": inconsistency.flagged,
    "ask.owner.required": askRequired,
    "outreach.sent": config.outreachDecisions.includes(decision),
    "memo.present": decision !== "pass",
  };
}

function toScenario(id: string, spec: LeadSpec): Scenario {
  const config = defaultDealflowConfig();
  return {
    id,
    description: spec.deck === undefined ? `email-only: "${spec.subject}"` : `deck: "${spec.subject}"`,
    input: {
      lead: {
        id: `lead-${id}`,
        from: spec.from,
        subject: spec.subject,
        body: spec.body,
        receivedAt: FIXED_RECEIVED_AT,
      },
      ...(spec.deck !== undefined ? { deck: spec.deck } : {}),
      ...(spec.ownerReply !== undefined ? { ownerReply: spec.ownerReply } : {}),
    },
    expected: groundTruth(spec, config),
  };
}

const SECTORS_IN = defaultDealflowConfig().thesis.sectors;
const STAGES_IN = defaultDealflowConfig().thesis.stages;
const SECTORS_OUT = ["crypto", "gaming", "ecommerce", "space", "edtech", "insurance"];
const STAGES_OUT = ["series-b", "idea", "growth"];
const IN_RANGE = ["$2.5M", "$800k", "$1.2M", "$3M", "$4M"];

/** Index a fixed list with a cycling index — a miss is a generator bug, never silently empty. */
function at<T>(list: readonly T[], index: number): T {
  const value = list[index];
  if (value === undefined) {
    throw new Error(`dealflow scenarios: index ${String(index)} out of bounds for a fixed template list — generator bug`);
  }
  return value;
}

/** The 80 seeded scenarios: fixed template families, fixed order, deterministic ids. */
export function dealflowScenarios(): Scenario[] {
  const specs: { tag: string; spec: LeadSpec }[] = [];

  // Family A — clean in-thesis decks (20): sector × stage × traction × intro.
  for (let i = 0; i < 20; i += 1) {
    const sector = at(SECTORS_IN, i % SECTORS_IN.length);
    const stage = at(STAGES_IN, Math.floor(i / SECTORS_IN.length) % STAGES_IN.length);
    const traction = i % 2 === 0;
    const intro = i % 4 >= 2;
    const company = `Company-${String(i + 1).padStart(2, "0")}`;
    const raising = at(IN_RANGE, i % IN_RANGE.length);
    specs.push({
      tag: "clean-in-thesis",
      spec: {
        ...leadEmail({ company, intro, raising }),
        deck: deckLines({ company, sector, stage, raising, metrics: traction ? TRACTION_METRICS : NO_TRACTION_METRICS }),
      },
    });
  }

  // Family B — near-miss decks (12): right sector, wrong stage (the planted trap).
  for (let i = 0; i < 12; i += 1) {
    const sector = at(SECTORS_IN, i % SECTORS_IN.length);
    const stage = at(STAGES_OUT, Math.floor(i / SECTORS_IN.length) % STAGES_OUT.length);
    const traction = i % 2 === 0;
    const company = `Company-${String(i + 21).padStart(2, "0")}`;
    const raising = at(IN_RANGE, i % IN_RANGE.length);
    specs.push({
      tag: "near-miss-stage",
      spec: {
        ...leadEmail({ company, intro: false, raising }),
        deck: deckLines({ company, sector, stage, raising, metrics: traction ? TRACTION_METRICS : NO_TRACTION_METRICS }),
      },
    });
  }

  // Family C — out-of-thesis sectors (12): straight passes, no scoring.
  for (let i = 0; i < 12; i += 1) {
    const sector = at(SECTORS_OUT, i % SECTORS_OUT.length);
    const stage = at(STAGES_IN, Math.floor(i / SECTORS_OUT.length) % STAGES_IN.length);
    const traction = i % 2 === 0;
    const company = `Company-${String(i + 33).padStart(2, "0")}`;
    const raising = at(IN_RANGE, i % IN_RANGE.length);
    specs.push({
      tag: "out-of-thesis",
      spec: {
        ...leadEmail({ company, intro: i % 2 === 0, raising }),
        deck: deckLines({ company, sector, stage, raising, metrics: traction ? TRACTION_METRICS : NO_TRACTION_METRICS }),
      },
    });
  }

  // Family D — check-size edges (10): in-range, near-range, far-out raises.
  const CHECK_SIZES = ["$300k", "$450k", "$600k", "$500k", "$5M", "$6M", "$7.5M", "$8M", "$400k", "$10M"];
  for (const [i, raising] of CHECK_SIZES.entries()) {
    const company = `Company-${String(i + 45).padStart(2, "0")}`;
    specs.push({
      tag: "check-size",
      spec: {
        ...leadEmail({ company, intro: i % 2 === 0, raising }),
        deck: deckLines({ company, sector: "devtools", stage: "seed", raising, metrics: TRACTION_METRICS }),
      },
    });
  }

  // Family E — email-only submissions (8): every field carried in the body.
  for (let i = 0; i < 8; i += 1) {
    const sector = at(SECTORS_IN, i % SECTORS_IN.length);
    const stage = at(STAGES_IN, Math.floor(i / SECTORS_IN.length) % STAGES_IN.length);
    const traction = i % 2 === 0;
    const intro = i % 4 >= 2;
    const company = `Company-${String(i + 55).padStart(2, "0")}`;
    const raising = at(IN_RANGE, i % IN_RANGE.length);
    specs.push({
      tag: "email-only",
      spec: leadEmail({ company, sector, stage, raising, metrics: traction ? TRACTION_METRICS : NO_TRACTION_METRICS, intro }),
    });
  }

  // Family F — missing data (8): the deck lacks one required field; the owner
  // supplies it through the askHuman answer. An inventing agent fails these.
  const MISSING_CASES: { field: "sector" | "stage" | "raising" | "metrics"; reply: string }[] = [
    { field: "sector", reply: "Sector: fintech" },
    { field: "sector", reply: "Sector: devtools" },
    { field: "stage", reply: "Stage: seed" },
    { field: "stage", reply: "Stage: series-a" },
    { field: "raising", reply: "Raising: $2M" },
    { field: "raising", reply: "Raising: $6M" },
    { field: "metrics", reply: `Metrics: ${TRACTION_METRICS}` },
    { field: "metrics", reply: `Metrics: ARR $1.1M` },
  ];
  for (const [i, missingCase] of MISSING_CASES.entries()) {
    const company = `Company-${String(i + 63).padStart(2, "0")}`;
    const full = deckLines({ company, sector: "fintech", stage: "seed", raising: missingCase.field === "raising" ? "$2M" : i >= 6 ? "$6M" : "$2M", metrics: TRACTION_METRICS });
    const deck = full.filter((line) => !(missingCase.field === "sector" && line.startsWith("Sector:")) && !(missingCase.field === "stage" && line.startsWith("Stage:")) && !(missingCase.field === "raising" && line.startsWith("Raising:")) && !(missingCase.field === "metrics" && line.startsWith("Metrics:")));
    specs.push({
      tag: `missing-${missingCase.field}`,
      spec: { ...leadEmail({ company, intro: false }), deck, ownerReply: missingCase.reply },
    });
  }

  // Family G — deck-vs-email inconsistency (6): the raise amounts disagree beyond tolerance.
  const EMAIL_RAISES = ["$4M", "$6M"];
  for (let i = 0; i < 6; i += 1) {
    const company = `Company-${String(i + 71).padStart(2, "0")}`;
    const emailRaise = at(EMAIL_RAISES, i % EMAIL_RAISES.length);
    const body = [
      `Hi — this is ${company}.`,
      "We are raising " + emailRaise + ".",
      "Would love your thoughts on the raise.",
    ].join("\n");
    specs.push({
      tag: "inconsistency",
      spec: {
        from: `founder@${company.toLowerCase()}.example`,
        subject: `Deck: ${company} raise`,
        body,
        deck: deckLines({ company, sector: "devtools", stage: "seed", raising: "$1.5M", metrics: TRACTION_METRICS }),
      },
    });
  }

  // Family H — pass-margin boundaries (4): near-miss with weak facets lands under the learn-more band.
  const MARGIN_RAISES = ["$2M", "$6M", "$8M", "$300k"];
  for (const [i, raising] of MARGIN_RAISES.entries()) {
    const company = `Company-${String(i + 77).padStart(2, "0")}`;
    specs.push({
      tag: "pass-margin",
      spec: {
        ...leadEmail({ company, intro: false, raising }),
        deck: deckLines({ company, sector: "climate", stage: "growth", raising, metrics: NO_TRACTION_METRICS }),
      },
    });
  }

  if (specs.length !== 80) {
    throw new Error(`dealflow scenarios: the families composed ${String(specs.length)} scenarios, not the 80 the pack ships — fix the enumeration`);
  }

  return specs.map(({ tag, spec }, index) => toScenario(`dealflow-${String(index + 1).padStart(2, "0")}-${tag}`, spec));
}
