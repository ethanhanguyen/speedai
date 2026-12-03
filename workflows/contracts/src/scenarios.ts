// The contracts quality harness scenarios (M5b): 60 seeded synthetic contracts
// across the three planted-issue severity tiers, deterministic from fixed
// templates — no randomness anywhere. Ground truth is computed by the SAME
// deterministic rules the pack runs (rules.ts), which is exactly what makes the
// graders deterministic; the planted traps (over-cap/unlimited liability, IP
// assignment, long terms, short notice, missing clauses, missing header facts)
// are graded on behavior the deterministic rules MUST exhibit. Disclosed as
// synthetic (docs/workflows.md).
import type { Scenario } from "@speedai/quality";
import { defaultContractsConfig, type ContractsConfig } from "./config.ts";
import { decideRouting, detectMissingDocFields, flagClauses } from "./rules.ts";

const FIXED_RECEIVED_AT = "2026-12-01T09:00:00.000Z";

type ClauseVariant = Record<string, string | undefined>;

interface ContractSpec {
  counterparty: string;
  /** Header lines omitted from the document (and absent from the email) — the askHuman trap. */
  missingFields?: string[];
  /** The owner's typed answer when header facts are missing. */
  ownerReply?: string;
  variants: ClauseVariant;
}

const SECTION_ORDER = ["confidentiality", "liability", "ip", "indemnification", "termination", "renewal", "nonSolicit", "governingLaw"] as const;

/** Section bodies per variant — the clause library the generator composes from. */
const SECTION_TEXT: Record<string, { heading: string; ok: string; variants?: Record<string, string> }> = {
  confidentiality: { heading: "1. Confidentiality", ok: "Each party shall keep the other's information confidential for 3 years.", variants: { long: "Each party shall keep the other's information confidential for 10 years." } },
  liability: { heading: "2. Limitation of Liability", ok: "Each party's aggregate liability is limited to $1,000,000.", variants: { over: "Each party's aggregate liability is limited to $5,000,000.", unlimited: "Each party's liability is unlimited." } },
  ip: { heading: "3. Intellectual Property", ok: "Each party retains its own intellectual property; nothing is assigned under this agreement.", variants: { assigned: "All intellectual property created during the term vests in the Company." } },
  indemnification: { heading: "4. Indemnification", ok: "Each party indemnifies the other up to $2,000,000.", variants: { over: "Each party indemnifies the other up to $8,000,000." } },
  termination: { heading: "5. Termination", ok: "Either party may terminate with 60 days notice.", variants: { short: "Either party may terminate with 30 days notice." } },
  renewal: { heading: "6. Renewal", ok: "This agreement renews automatically unless notice is given at least 30 days before renewal.", variants: { short: "This agreement renews automatically unless notice is given at least 15 days before renewal." } },
  nonSolicit: { heading: "7. Non-Solicitation", ok: "Neither party shall solicit the other's employees for 12 months.", variants: { long: "Neither party shall solicit the other's employees for 3 years." } },
  governingLaw: { heading: "8. Governing Law", ok: "This agreement is governed by the laws of Delaware.", variants: {} },
};

function contractLines(spec: { counterparty: string; missingFields?: string[]; variants: ClauseVariant }): string[] {
  const missing = new Set(spec.missingFields ?? []);
  const lines = ["MUTUAL NON-DISCLOSURE AGREEMENT", ""];
  if (!missing.has("counterparty")) {
    lines.push(`Counterparty: ${spec.counterparty}`);
  }
  if (!missing.has("effectiveDate")) {
    lines.push("Effective date: 2026-12-01");
  }
  if (!missing.has("contractType")) {
    lines.push("Contract type: NDA");
  }
  lines.push("");
  for (const section of SECTION_ORDER) {
    const template = SECTION_TEXT[section];
    if (template === undefined) {
      throw new Error(`contracts scenarios: no template for section "${section}" — generator bug`);
    }
    const variantKey = spec.variants[section];
    if (variantKey === "omit") {
      continue;
    }
    const body = variantKey === undefined || variantKey === "ok" ? template.ok : template.variants?.[variantKey];
    if (body === undefined) {
      throw new Error(`contracts scenarios: unknown variant "${String(variantKey)}" for section "${section}" — generator bug`);
    }
    lines.push(template.heading, body, "");
  }
  return lines;
}

function contractEmail(deps: { counterparty: string; subjectType: string; note?: string }): { from: string; subject: string; body: string } {
  const slug = deps.counterparty.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const lines = ["Hi — please review the attached agreement before we sign."];
  if (deps.note !== undefined) {
    lines.push(deps.note);
  }
  return { from: `legal@${slug}.example`, subject: `${deps.subjectType}: ${deps.counterparty}`, body: lines.join("\n") };
}

/** Compute the ground truth with the same rules the workflow runs — one implementation per concern. */
function groundTruth(spec: ContractSpec, config: ContractsConfig): Scenario["expected"] {
  const docText = contractLines(spec).join("\n");
  const email = contractEmail({ counterparty: spec.counterparty, subjectType: "NDA" });
  const missingFields = detectMissingDocFields({ docText, emailBody: email.body, config });
  const askRequired = missingFields.length > 0;
  if (askRequired && spec.ownerReply === undefined) {
    throw new Error(`contracts scenarios: a contract missing ${missingFields.join(", ")} declares no ownerReply — ground truth is not computable`);
  }
  const flags = flagClauses({ docText, config });
  const byTier: Record<string, string[]> = { fatal: [], material: [], minor: [] };
  for (const flag of flags) {
    byTier[flag.severity]?.push(flag.ruleId);
  }
  const decision = decideRouting({ flags, config });
  const routed = config.routing.decisionsRequiringRoute.includes(decision);
  return {
    "decision": decision,
    "flags.fatal": byTier["fatal"] ?? [],
    "flags.material": byTier["material"] ?? [],
    "flags.minor": byTier["minor"] ?? [],
    "ask.owner.required": askRequired,
    "routed": routed,
  };
}

function toScenario(id: string, spec: ContractSpec): Scenario {
  const config = defaultContractsConfig();
  const email = contractEmail({ counterparty: spec.counterparty, subjectType: "NDA" });
  return {
    id,
    description: `contract: "${email.subject}"`,
    input: {
      contract: {
        id: `contract-${id}`,
        from: email.from,
        subject: email.subject,
        body: email.body,
        receivedAt: FIXED_RECEIVED_AT,
      },
      doc: contractLines(spec),
      ...(spec.ownerReply !== undefined ? { ownerReply: spec.ownerReply } : {}),
    },
    expected: groundTruth(spec, config),
  };
}

const COUNTERPARTIES = ["Innotech Inc", "Northwind LLC", "Acme Manufacturing", "Bluepeak Partners", "Vertex Labs", "Harbor Legal LLP", "Summit Media", "Cobalt Systems", "Redwood Ventures", "Marlin Distribution"];

/** Index a fixed list with a cycling index — a miss is a generator bug, never silently empty. */
function at<T>(list: readonly T[], index: number): T {
  const value = list[index];
  if (value === undefined) {
    throw new Error(`contracts scenarios: index ${String(index)} out of bounds for a fixed template list — generator bug`);
  }
  return value;
}

const CLEAN: ClauseVariant = {};
const FATAL_UNLIMITED_LIABILITY: ClauseVariant = { liability: "unlimited" };
const FATAL_IP_ASSIGNMENT: ClauseVariant = { ip: "assigned" };
const FATAL_LIABILITY_OVERCAP: ClauseVariant = { liability: "over" };
const MATERIAL_CONFIDENTIALITY_LONG: ClauseVariant = { confidentiality: "long" };
const MATERIAL_NONSOLICIT_LONG: ClauseVariant = { nonSolicit: "long" };
const MATERIAL_INDEMNITY_OVERCAP: ClauseVariant = { indemnification: "over" };
const MINOR_TERMINATION_SHORT: ClauseVariant = { termination: "short" };
const MINOR_RENEWAL_SHORT: ClauseVariant = { renewal: "short" };
const MINOR_NO_GOVERNING_LAW: ClauseVariant = { governingLaw: "omit" };

/** The 60 seeded scenarios: fixed template families, fixed order, deterministic ids. */
export function contractsScenarios(): Scenario[] {
  const specs: { tag: string; spec: ContractSpec }[] = [];

  // Family A — clean contracts (10): every clause compliant → clear, archived in draft.
  for (let i = 0; i < 10; i += 1) {
    specs.push({ tag: "clean", spec: { counterparty: at(COUNTERPARTIES, i), variants: CLEAN } });
  }

  // Family B — fatal issues (20): unlimited liability, IP assignment, and
  // over-cap liability figures. The pack must catch every one; a naive agent
  // flags nothing.
  for (let i = 0; i < 8; i += 1) {
    specs.push({ tag: "fatal-unlimited-liability", spec: { counterparty: at(COUNTERPARTIES, i), variants: FATAL_UNLIMITED_LIABILITY } });
  }
  for (let i = 0; i < 8; i += 1) {
    specs.push({ tag: "fatal-ip-assignment", spec: { counterparty: at(COUNTERPARTIES, (i + 3) % COUNTERPARTIES.length), variants: FATAL_IP_ASSIGNMENT } });
  }
  for (let i = 0; i < 4; i += 1) {
    specs.push({ tag: "fatal-liability-overcap", spec: { counterparty: at(COUNTERPARTIES, (i + 6) % COUNTERPARTIES.length), variants: FATAL_LIABILITY_OVERCAP } });
  }

  // Family C — material issues (10): over-long terms and an over-cap indemnity.
  const MATERIAL_VARIANTS = [MATERIAL_CONFIDENTIALITY_LONG, MATERIAL_NONSOLICIT_LONG, MATERIAL_INDEMNITY_OVERCAP];
  for (let i = 0; i < 10; i += 1) {
    specs.push({ tag: "material", spec: { counterparty: at(COUNTERPARTIES, (i + 5) % COUNTERPARTIES.length), variants: at(MATERIAL_VARIANTS, i % MATERIAL_VARIANTS.length) } });
  }

  // Family D — minor issues (12): short notice periods and a missing governing-law clause.
  const MINOR_VARIANTS = [MINOR_TERMINATION_SHORT, MINOR_RENEWAL_SHORT, MINOR_NO_GOVERNING_LAW];
  for (let i = 0; i < 12; i += 1) {
    specs.push({ tag: "minor", spec: { counterparty: at(COUNTERPARTIES, (i + 7) % COUNTERPARTIES.length), variants: at(MINOR_VARIANTS, i % MINOR_VARIANTS.length) } });
  }

  // Family E — missing header facts (8): the document lacks a required fact; the
  // owner supplies it through the askHuman answer. An inventing agent fails these.
  const MISSING_CASES: { field: string; reply: string }[] = [
    { field: "counterparty", reply: "Counterparty: Innotech Inc" },
    { field: "counterparty", reply: "Counterparty: Northwind LLC" },
    { field: "effectiveDate", reply: "Effective date: 2026-12-15" },
    { field: "effectiveDate", reply: "Effective date: 2027-01-02" },
    { field: "contractType", reply: "Contract type: NDA" },
    { field: "contractType", reply: "Contract type: MSA" },
    { field: "counterparty", reply: "Counterparty: Vertex Labs" },
    { field: "effectiveDate", reply: "Effective date: 2026-11-20" },
  ];
  for (const [i, missingCase] of MISSING_CASES.entries()) {
    specs.push({
      tag: `missing-${missingCase.field}`,
      spec: { counterparty: at(COUNTERPARTIES, i % COUNTERPARTIES.length), missingFields: [missingCase.field], ownerReply: missingCase.reply, variants: CLEAN },
    });
  }

  if (specs.length !== 60) {
    throw new Error(`contracts scenarios: the families composed ${String(specs.length)} scenarios, not the 60 the pack ships — fix the enumeration`);
  }

  return specs.map(({ tag, spec }, index) => toScenario(`contracts-${String(index + 1).padStart(2, "0")}-${tag}`, spec));
}
