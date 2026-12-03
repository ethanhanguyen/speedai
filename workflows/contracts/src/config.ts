// The contracts pack's config slice (invariant 3: every threshold lives in typed
// config). Sourced from settings.workflow["contracts"] — package defaults here,
// workspace and workflow override layers win per the documented precedence chain.
// A legal team customizes the pack by changing this slice, never the code: the
// clause library, the severity of each rule, and the routing destinations are
// all config.
import { z } from "zod";

export const TIER_VALUES = ["fatal", "material", "minor"] as const;
export const TierSchema = z.enum(TIER_VALUES);
export type Tier = (typeof TIER_VALUES)[number];

export const ROUTE_DECISIONS = ["counsel-review", "redline", "clear"] as const;
export const DecisionSchema = z.enum(ROUTE_DECISIONS);
export type Decision = (typeof ROUTE_DECISIONS)[number];

const USD = z.number().int().min(0);

/**
 * What a clause rule checks, once the clause body is located:
 * - cap: an aggregate dollar cap must be stated and must not exceed maxUsd
 *   (an absent section, "unlimited", or an over-cap figure all violate).
 * - maxDays: when the section exists, its duration must not exceed maxDays
 *   (an unparseable duration violates; an absent section passes — nothing to bound).
 * - minDays: when the section exists, its duration must be at least minDays
 *   (notice periods: too-short notice is the violation, as is no stated period).
 * - prohibited: the clause body must not contain any of the marker patterns
 *   (presence of the section alone is fine — an explicit disclaimer is compliant).
 * - required: the section must exist at all.
 */
const ClausePolicySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("cap"), maxUsd: USD }),
  z.object({ kind: z.literal("maxDays"), maxDays: z.number().int().min(1) }),
  z.object({ kind: z.literal("minDays"), minDays: z.number().int().min(1) }),
  z.object({ kind: z.literal("prohibited"), markers: z.array(z.string().min(1)).min(1) }),
  z.object({ kind: z.literal("required") }),
]);
export type ClausePolicy = z.infer<typeof ClausePolicySchema>;

const ClauseRuleSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  /** Case-insensitive substring locating the clause's heading line in the document. */
  sectionPattern: z.string().min(1),
  policy: ClausePolicySchema,
  /** The severity a violation of this rule is flagged at — the tier system's source of truth. */
  severity: TierSchema,
  /** The markup suggestion the pack attaches when this rule is violated. */
  markup: z.string().min(1),
});
export type ClauseRule = z.infer<typeof ClauseRuleSchema>;

/** Structured header facts every contract must carry; a missing one triggers the askHuman path. */
const DocFieldPatternSchema = z.string().min(1);

export const ContractsConfigSchema = z.object({
  /** Workspace this pack reviews for (single-tenant pack deployment). */
  workspaceId: z.string().min(1).default("contracts"),
  /** Folder the emailInbound trigger watches. */
  folder: z.string().min(1).default("Contracts"),
  /** The clause library: the pack's customizable review policy. */
  clauseRules: z.array(ClauseRuleSchema).min(1).default([
    {
      id: "liability-cap",
      label: "Limitation of Liability",
      sectionPattern: "limitation of liability",
      policy: { kind: "cap", maxUsd: 1_000_000 },
      severity: "fatal",
      markup: "Insert an aggregate liability cap at the greater of fees paid in the trailing 12 months or a fixed six-figure amount; strike any unlimited-liability language.",
    },
    {
      id: "ip-assignment",
      label: "Intellectual Property Assignment",
      sectionPattern: "intellectual property",
      policy: { kind: "prohibited", markers: ["vests in", "assigns to", "assigned to", "shall assign"] },
      severity: "fatal",
      markup: "Strike the assignment language; each party retains all intellectual property it brings or creates.",
    },
    {
      id: "indemnification-cap",
      label: "Indemnification Cap",
      sectionPattern: "indemnification",
      policy: { kind: "cap", maxUsd: 2_000_000 },
      severity: "material",
      markup: "Cap indemnification obligations at the same aggregate cap as liability, and make them mutual.",
    },
    {
      id: "confidentiality-term",
      label: "Confidentiality Term",
      sectionPattern: "confidentiality",
      policy: { kind: "maxDays", maxDays: 1_825 },
      severity: "material",
      markup: "Reduce the confidentiality term to five years from disclosure, or tie it to trade-secret status only.",
    },
    {
      id: "non-solicit-term",
      label: "Non-Solicitation Term",
      sectionPattern: "non-solicitation",
      policy: { kind: "maxDays", maxDays: 365 },
      severity: "material",
      markup: "Reduce the non-solicitation window to twelve months and scope it to direct contacts only.",
    },
    {
      id: "termination-notice",
      label: "Termination Notice",
      sectionPattern: "termination",
      policy: { kind: "minDays", minDays: 60 },
      severity: "minor",
      markup: "Extend the termination notice to sixty days for convenience.",
    },
    {
      id: "renewal-notice",
      label: "Renewal Notice",
      sectionPattern: "renewal",
      policy: { kind: "minDays", minDays: 30 },
      severity: "minor",
      markup: "Require at least thirty days notice before any automatic renewal.",
    },
    {
      id: "governing-law",
      label: "Governing Law",
      sectionPattern: "governing law",
      policy: { kind: "required" },
      severity: "minor",
      markup: "Add a governing-law clause naming the jurisdiction before signature.",
    },
  ]),
  /** Header facts parsed out of the document (and backfilled by the owner's askHuman answer). */
  docFieldPatterns: z
    .record(z.string().min(1), DocFieldPatternSchema)
    .default({
      counterparty: "counterparty:\\s*([^\\n]+)",
      effectiveDate: "effective date:\\s*([^\\n]+)",
      contractType: "contract type:\\s*([^\\n]+)",
    }),
  /** Decisions that route the review package out of draft state — always behind the approval gate. */
  routing: z
    .object({
      decisionsRequiringRoute: z.array(DecisionSchema).min(0).default(["counsel-review", "redline"]),
      destinations: z
        .object({
          "counsel-review": z.object({ to: z.string().min(1), subject: z.string().min(1), body: z.string().min(1) }).default({ to: "counsel@firm.example", subject: "Contract needs counsel review: ", body: "Counsel review requested. Review package:\n" }),
          "redline": z.object({ to: z.string().min(1), subject: z.string().min(1), body: z.string().min(1) }).default({ to: "contracts-desk@firm.example", subject: "Contract ready for redline: ", body: "Redline requested on the flagged clauses. Review package:\n" }),
          // Present so the record is total; "clear" runs never reach routing (the
          // contract stays in draft and is archived in place, no sign-off needed).
          "clear": z.object({ to: z.string(), subject: z.string(), body: z.string() }).default({ to: "", subject: "", body: "" }),
        })
        .default({ "counsel-review": { to: "counsel@firm.example", subject: "Contract needs counsel review: ", body: "Counsel review requested. Review package:\n" }, "redline": { to: "contracts-desk@firm.example", subject: "Contract ready for redline: ", body: "Redline requested on the flagged clauses. Review package:\n" }, "clear": { to: "", subject: "", body: "" } }),
    })
    .default({ decisionsRequiringRoute: ["counsel-review", "redline"], destinations: { "counsel-review": { to: "counsel@firm.example", subject: "Contract needs counsel review: ", body: "Counsel review requested. Review package:\n" }, "redline": { to: "contracts-desk@firm.example", subject: "Contract ready for redline: ", body: "Redline requested on the flagged clauses. Review package:\n" }, "clear": { to: "", subject: "", body: "" } } }),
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
export type ContractsConfig = z.infer<typeof ContractsConfigSchema>;

/**
 * Validate the loaded settings slice for this pack. Fails at startup with the
 * offending paths — never silently runs on a bad or missing slice. Structural
 * rules the schema cannot express are checked here: duplicate rule ids and
 * duplicate section patterns would make flags ambiguous (two rules claiming one
 * clause), so both fail the load.
 */
export function loadContractsConfig(settings: { workflow: Record<string, Record<string, unknown>> }): ContractsConfig {
  const slice = settings.workflow["contracts"] ?? {};
  const parsed = ContractsConfigSchema.safeParse(slice);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => `workflow.contracts.${issue.path.join(".")}: ${issue.message}`).join("; ");
    throw new Error(`Invalid contracts workflow config — ${details}`);
  }
  const config = parsed.data;
  const ids = new Set<string>();
  const patterns = new Set<string>();
  for (const rule of config.clauseRules) {
    if (ids.has(rule.id)) {
      throw new Error(`Invalid contracts workflow config — duplicate clause rule id "${rule.id}"`);
    }
    if (patterns.has(rule.sectionPattern.toLowerCase())) {
      throw new Error(`Invalid contracts workflow config — clause rules "${rule.id}" and another rule share the section pattern "${rule.sectionPattern}"`);
    }
    ids.add(rule.id);
    patterns.add(rule.sectionPattern.toLowerCase());
  }
  return config;
}

/** The pack-default config — what the scenario generator's ground truth is computed against. */
export function defaultContractsConfig(): ContractsConfig {
  const parsed = ContractsConfigSchema.safeParse({});
  if (!parsed.success) {
    throw new Error(`contracts: pack-default config failed its own schema — ${parsed.error.message}`);
  }
  return parsed.data;
}
