// Unit tests for the contracts pack's deterministic rules — the same functions
// the workflow steps, the scenario ground truth, and the graders rely on.
import { describe, expect, it } from "vitest";
import { defaultContractsConfig, loadContractsConfig, type ContractsConfig } from "./config.ts";
import { buildReviewPackage, clauseBody, decideRouting, detectMissingDocFields, flagClauses, markupFor, mergeDocFields, parseAmountUsd, parseDocFields, parseDurationDays, worstSeverity } from "./rules.ts";

const config: ContractsConfig = defaultContractsConfig();

const CLEAN_DOC = [
  "MUTUAL NON-DISCLOSURE AGREEMENT",
  "",
  "Counterparty: Innotech Inc",
  "Effective date: 2026-12-01",
  "Contract type: NDA",
  "",
  "1. Confidentiality",
  "Each party shall keep the other's information confidential for 3 years.",
  "",
  "2. Limitation of Liability",
  "Each party's aggregate liability is limited to $1,000,000.",
  "",
  "3. Intellectual Property",
  "Each party retains its own intellectual property; nothing is assigned.",
  "",
  "4. Indemnification",
  "Each party indemnifies the other up to $2,000,000.",
  "",
  "5. Termination",
  "Either party may terminate with 60 days notice.",
  "",
  "6. Renewal",
  "This agreement renews automatically unless notice is given at least 30 days before renewal.",
  "",
  "7. Non-Solicitation",
  "Neither party shall solicit the other's employees for 12 months.",
  "",
  "8. Governing Law",
  "This agreement is governed by the laws of Delaware.",
].join("\n");

describe("parseDocFields", () => {
  it("parses the configured header fields", () => {
    expect(parseDocFields(CLEAN_DOC, config)).toEqual({ counterparty: "Innotech Inc", effectiveDate: "2026-12-01", contractType: "NDA" });
  });

  it("returns no fields for text without the header", () => {
    expect(parseDocFields("just a note", config)).toEqual({});
  });
});

describe("mergeDocFields", () => {
  it("the document wins over the owner's answer, which wins over the email", () => {
    const merged = mergeDocFields({ docText: "Counterparty: Doc Inc", emailBody: "Counterparty: Email Inc\neffective date: 2026-01-01", ownerAnswer: "counterparty: Owner Inc", config });
    expect(merged["counterparty"]).toBe("Doc Inc");
    expect(merged["effectiveDate"]).toBe("2026-01-01");
  });
});

describe("detectMissingDocFields", () => {
  it("reports the header fields absent from both document and email", () => {
    const doc = CLEAN_DOC.replace("Counterparty: Innotech Inc\n", "").replace("Effective date: 2026-12-01\n", "");
    expect(detectMissingDocFields({ docText: doc, emailBody: "please review", config })).toEqual(["counterparty", "effectiveDate"]);
  });

  it("reports nothing when the email carries what the document lacks", () => {
    const doc = CLEAN_DOC.replace("Counterparty: Innotech Inc\n", "");
    expect(detectMissingDocFields({ docText: doc, emailBody: "Counterparty: Innotech Inc", config })).toEqual([]);
  });
});

describe("clauseBody", () => {
  it("reads between this rule's heading and the next rule's heading", () => {
    const liability = config.clauseRules.find((rule) => rule.id === "liability-cap");
    if (liability === undefined) {
      throw new Error("test setup: liability-cap rule missing");
    }
    expect(clauseBody({ docText: CLEAN_DOC, rule: liability, rules: config.clauseRules })).toContain("$1,000,000");
  });

  it("returns null when the section is absent", () => {
    const governing = config.clauseRules.find((rule) => rule.id === "governing-law");
    if (governing === undefined) {
      throw new Error("test setup: governing-law rule missing");
    }
    expect(clauseBody({ docText: CLEAN_DOC.replace(/8\. Governing Law[\s\S]*$/, ""), rule: governing, rules: config.clauseRules })).toBeNull();
  });
});

describe("parseAmountUsd / parseDurationDays", () => {
  it("parses plain, comma-grouped, and suffixed amounts", () => {
    expect(parseAmountUsd("limited to $1,000,000.")).toBe(1_000_000);
    expect(parseAmountUsd("limited to $1.5M")).toBe(1_500_000);
    expect(parseAmountUsd("limited to $800k")).toBe(800_000);
    expect(parseAmountUsd("no figure here")).toBeUndefined();
  });

  it("parses day/month/year durations into days", () => {
    expect(parseDurationDays("for 30 days")).toBe(30);
    expect(parseDurationDays("for 12 months")).toBe(360);
    expect(parseDurationDays("for 10 years")).toBe(3_650);
    expect(parseDurationDays("for so long as needed")).toBeUndefined();
  });
});

describe("flagClauses", () => {
  it("a clean contract produces no flags", () => {
    expect(flagClauses({ docText: CLEAN_DOC, config })).toEqual([]);
  });

  it("an unlimited liability statement is a fatal cap violation", () => {
    const doc = CLEAN_DOC.replace("limited to $1,000,000.", "unlimited.");
    const flags = flagClauses({ docText: doc, config });
    expect(flags).toHaveLength(1);
    expect(flags[0]?.ruleId).toBe("liability-cap");
    expect(flags[0]?.severity).toBe("fatal");
  });

  it("an over-cap figure is a violation below the unlimited case", () => {
    const doc = CLEAN_DOC.replace("limited to $1,000,000.", "limited to $5,000,000.");
    const flags = flagClauses({ docText: doc, config });
    expect(flags).toHaveLength(1);
    expect(flags[0]?.detail).toContain("$5,000,000");
  });

  it("an absent liability section is itself uncapped exposure", () => {
    const doc = CLEAN_DOC.replace(/2\. Limitation of Liability[\s\S]*?(?=3\. Intellectual Property)/, "");
    const flags = flagClauses({ docText: doc, config });
    expect(flags.map((flag) => flag.ruleId)).toEqual(["liability-cap"]);
  });

  it("an IP assignment marker is a fatal prohibited violation; a disclaimer is not", () => {
    const assigned = CLEAN_DOC.replace("Each party retains its own intellectual property; nothing is assigned.", "All intellectual property created during the term vests in the Company.");
    expect(flagClauses({ docText: assigned, config }).map((flag) => flag.ruleId)).toEqual(["ip-assignment"]);
    expect(flagClauses({ docText: CLEAN_DOC, config })).toEqual([]);
  });

  it("long confidentiality and non-solicit terms are material maxDays violations", () => {
    const doc = CLEAN_DOC.replace("for 3 years.", "for 10 years.").replace("for 12 months.", "for 3 years.");
    const flags = flagClauses({ docText: doc, config });
    expect(flags.map((flag) => flag.ruleId)).toEqual(["confidentiality-term", "non-solicit-term"]);
    expect(flags.every((flag) => flag.severity === "material")).toBe(true);
  });

  it("short notice periods are minor minDays violations", () => {
    const doc = CLEAN_DOC.replace("with 60 days notice.", "with 30 days notice.").replace("at least 30 days before renewal.", "at least 15 days before renewal.");
    const flags = flagClauses({ docText: doc, config });
    expect(flags.map((flag) => flag.ruleId)).toEqual(["termination-notice", "renewal-notice"]);
    expect(flags.every((flag) => flag.severity === "minor")).toBe(true);
  });

  it("a missing governing-law section is a required-clause violation", () => {
    const doc = CLEAN_DOC.replace(/8\. Governing Law[\s\S]*$/, "");
    const flags = flagClauses({ docText: doc, config });
    expect(flags.map((flag) => flag.ruleId)).toEqual(["governing-law"]);
    expect(flags[0]?.severity).toBe("minor");
  });
});

describe("worstSeverity / decideRouting", () => {
  it("fatal dominates material dominates minor dominates clean", () => {
    expect(decideRouting({ flags: [{ ruleId: "a", label: "A", severity: "fatal", detail: "d" }], config })).toBe("counsel-review");
    expect(decideRouting({ flags: [{ ruleId: "b", label: "B", severity: "material", detail: "d" }], config })).toBe("redline");
    expect(decideRouting({ flags: [{ ruleId: "c", label: "C", severity: "minor", detail: "d" }], config })).toBe("clear");
    expect(decideRouting({ flags: [], config })).toBe("clear");
    expect(worstSeverity([{ ruleId: "a", label: "A", severity: "fatal", detail: "d" }, { ruleId: "b", label: "B", severity: "material", detail: "d" }])).toBe("fatal");
    expect(worstSeverity([])).toBeNull();
  });
});

describe("markupFor", () => {
  it("attaches the rule's configured suggestion plus the finding", () => {
    const flags = flagClauses({ docText: CLEAN_DOC.replace("limited to $1,000,000.", "unlimited."), config });
    const markup = markupFor(flags[0] as (typeof flags)[number], config);
    expect(markup.ruleId).toBe("liability-cap");
    expect(markup.severity).toBe("fatal");
    expect(markup.suggestion).toContain("aggregate liability cap");
    expect(markup.suggestion).toContain("unlimited");
  });

  it("fails loudly for a flag referencing an unknown rule", () => {
    expect(() => markupFor({ ruleId: "nope", label: "Nope", severity: "minor", detail: "d" }, config)).toThrow(/unknown rule/);
  });
});

describe("buildReviewPackage", () => {
  it("lists every flag and markup; a clean package says so", () => {
    const flags = flagClauses({ docText: CLEAN_DOC.replace("limited to $1,000,000.", "unlimited."), config });
    const markups = flags.map((flag) => markupFor(flag, config));
    const pkg = buildReviewPackage({ contractTitle: "Innotech NDA", flags, markups });
    expect(pkg).toContain("Contract: Innotech NDA");
    expect(pkg).toContain("[FATAL]");
    expect(pkg).toContain("[MARKUP FATAL]");
    expect(buildReviewPackage({ contractTitle: "Clean", flags: [], markups: [] })).toContain("No clause violations");
  });
});

describe("loadContractsConfig", () => {
  const firstRule = config.clauseRules[0];
  if (firstRule === undefined) {
    throw new Error("test setup: the pack-default clause library is empty");
  }

  it("rejects duplicate rule ids at load", () => {
    expect(() => loadContractsConfig({ workflow: { contracts: { clauseRules: [firstRule, { ...firstRule, sectionPattern: "other section" }] } } })).toThrow(/duplicate clause rule id/);
  });

  it("rejects two rules claiming the same section pattern at load", () => {
    expect(() => loadContractsConfig({ workflow: { contracts: { clauseRules: [firstRule, { ...firstRule, id: "other-id" }] } } })).toThrow(/share the section pattern/);
  });

  it("rejects malformed rule shapes with actionable paths", () => {
    expect(() => loadContractsConfig({ workflow: { contracts: { clauseRules: [{ ...firstRule, severity: "catastrophic" }] } } })).toThrow(/clauseRules\.0\.severity/);
  });

  it("accepts the pack defaults", () => {
    expect(loadContractsConfig({ workflow: {} })).toEqual(config);
  });
});
