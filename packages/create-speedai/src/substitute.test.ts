// Substitution unit tests (M5c): the real base-pack token lists, exercised
// against every touchpoint the packs actually use — config slice keys,
// camelCase-embedded identifiers, workflow names, schema constants, prose, and
// path segments. These tests are the guard that a generated pack's config
// precedence chain targets ITS slice, not the base pack's (no silent mis-wiring).
import { describe, expect, it } from "vitest";
import { findBasePack } from "./bases.ts";
import { deriveNameForms } from "./naming.ts";
import { applySubstitutions, substitutePath, substituteSource } from "./substitute.ts";

const grants = deriveNameForms("grants");
const ndas = deriveNameForms("ndas");

describe("dealflow tokens → grants", () => {
  const tokens = findBasePack("dealflow")?.tokens;
  it("the dealflow base pack exists with its tokens", () => {
    expect(tokens).toBeDefined();
  });
  if (tokens === undefined) {
    return;
  }
  const apply = (text: string): string => applySubstitutions(text, tokens, grants);

  it("renames the config slice key — the precedence chain must target the new pack", () => {
    expect(apply('settings.workflow["dealflow"] ?? {}')).toBe('settings.workflow["grants"] ?? {}');
    expect(apply("workflow.dealflow.nextStepFor")).toBe("workflow.grants.nextStepFor");  });

  it("renames camelCase-embedded identifiers", () => {
    expect(apply("loadDealflowConfig(deps.settings)")).toBe("loadGrantsConfig(deps.settings)");
    expect(apply("createDealflowWorkflow")).toBe("createGrantsWorkflow");
    expect(apply("DealflowConfigSchema")).toBe("GrantsConfigSchema");
  });

  it("renames workflow names, log tags, and grader names", () => {
    expect(apply('"dealflow-triage" | "dealflow-baseline"')).toBe('"grants-triage" | "grants-baseline"');
    expect(apply('"dealflow: lead loaded"')).toBe('"grants: lead loaded"');
    expect(apply('decisionGrader("dealflow-trajectory")')).toBe('decisionGrader("grants-trajectory")');
  });

  it("renames the workspace package name", () => {
    expect(apply("@speedai-workflows/dealflow")).toBe("@speedai-workflows/grants");
  });

  it("renames path segments", () => {
    expect(substitutePath("src/dealflow.ts", tokens, grants)).toBe("src/grants.ts");
  });

  it("regression: hyphenated names never inject a hyphen into an identifier (the vendor-papers crash)", () => {
    const dealDesk = deriveNameForms("deal-desk");
    const apply = (text: string): string => applySubstitutions(text, tokens, dealDesk);
    expect(apply("dealflowGraders, dealflowScenarios")).toBe("dealDeskGraders, dealDeskScenarios");
    expect(apply('settings.workflow["dealflow"]')).toBe('settings.workflow["dealDesk"]');
    expect(apply('"dealflow-triage"')).toBe('"deal-desk-triage"');
  });
});

describe("contracts tokens → ndas", () => {
  const tokens = findBasePack("contracts")?.tokens;
  it("the contracts base pack exists with its tokens", () => {
    expect(tokens).toBeDefined();
  });
  if (tokens === undefined) {
    return;
  }
  const apply = (text: string): string => applySubstitutions(text, tokens, ndas);
  const substitute = (text: string): string => substituteSource(text, "src/x.ts", tokens, ndas);

  it("renames plurals everywhere they embed", () => {
    expect(substitute('settings.workflow["contracts"]')).toBe('settings.workflow["ndas"]');
    expect(substitute("createContractsWorkflow")).toBe("createNdasWorkflow");
    expect(substitute('"contracts-review" | "contracts-baseline"')).toBe('"ndas-review" | "ndas-baseline"');
    expect(substitute("@speedai-workflows/contracts")).toBe("@speedai-workflows/ndas");
  });

  it("renames the singular word including camelCase suffixes", () => {
    expect(substitute("submitContract(contractId)")).toBe("submitNda(ndaId)");
    expect(substitute("ContractsConfigSchema")).toBe("NdasConfigSchema");
    expect(substitute('decisionGrader("contract-decision")')).toBe('decisionGrader("nda-decision")');
  });

  it("keeps case-insensitive string pairs matched: doc text and config patterns stay the same letters", () => {
    const vendorPapers = deriveNameForms("vendor-papers");
    const substitute = (text: string): string => substituteSource(text, "src/x.ts", tokens, vendorPapers);
    // SCREAMING pair: doc heading vs pattern.
    const docLine = substitute('lines.push("CONTRACT TYPE: services agreement");');
    const pattern = substitute('sectionPattern: "contract type",');
    expect(docLine).toContain("VENDOR-PAPER TYPE");
    expect(pattern).toContain("vendor-paper type");
    expect(new RegExp(pattern.match(/"([^"]+)"/)?.[1] ?? "", "i").test(docLine.match(/"([^"]+)"/)?.[1] ?? "")).toBe(true);
    // Pascal pair: the generated doc line and the owner-reply text vs the
    // config regex pattern — all must remain case-insensitively equal.
    const pascalLine = substitute('lines.push("Contract type: NDA");');
    const reply = substitute('{ field: "contractType", reply: "Contract type: NDA" },');
    const regexSource = substitute('contractType: "contract type:\\s*([^\\n]+)",');
    expect(pascalLine).toContain('"Vendor-Paper type: NDA"');
    expect(reply).toContain('reply: "Vendor-Paper type: NDA"');
    expect(regexSource).toContain("vendorPaperType: \"vendor-paper type:");
    const source = regexSource.match(/"([^"]+)"/)?.[1] ?? "";
    expect(new RegExp(source, "i").test("Vendor-Paper type: NDA")).toBe(true);
  });

  it("leaves English prose built on the stem alone untouched", () => {
    expect(apply("the contracting parties")).toBe("the contracting parties");
    expect(apply("contractual obligations")).toBe("contractual obligations");
  });

  it("renames path segments including the singular data-model file", () => {
    expect(substitutePath("src/contract.ts", tokens, ndas)).toBe("src/nda.ts");
  });

  it("regression: hyphenated names keep identifiers valid — camelCase-embedded occurrences take the camel form", () => {
    const vendorPapers = deriveNameForms("vendor-papers");
    const substitute = (text: string): string => substituteSource(text, "src/x.ts", tokens, vendorPapers);
    expect(substitute("contractsGraders, contractsScenarios")).toBe("vendorPapersGraders, vendorPapersScenarios");
    expect(substitute("submitContract(contractId)")).toBe("submitVendorPaper(vendorPaperId)");
    // Schema constants in a code position take the underscore form — asserted
    // in the source-aware test below.
    // The slice key takes the camel form on BOTH sides (loader string via the
    // paired quoted key, object keys via code context) — same form or
    // overrides silently miss the slice.
    expect(substitute('settings.workflow["contracts"]')).toBe('settings.workflow["vendorPapers"]');
    // Workflow names are data-plane strings — kebab.
    expect(substitute('"contracts-review"')).toBe('"vendor-papers-review"');
  });

  it("regression: TypeScript sources keep bare identifiers valid — strings and comments take the declared forms", () => {
    const vendorPapers = deriveNameForms("vendor-papers");
    const substitute = (text: string): string => substituteSource(text, "src/testkit.ts", tokens, vendorPapers);
    // The exact crash: `const contract = contractFrom(scenario)` is code — camelSing.
    expect(substitute("const contract = contractFrom(scenario);")).toBe("const vendorPaper = vendorPaperFrom(scenario);");
    // String context: the workflow name and the slice key take the declared kebab form.
    expect(substitute('workflowName: workflow ?? "contracts-review",')).toBe('workflowName: workflow ?? "vendor-papers-review",');
    // Comment context: prose takes the declared kebab form.
    expect(substitute("// the contracts baseline grades on the fair subset")).toBe("// the vendor-papers baseline grades on the fair subset");
    // Escaped quote inside a string does not break the scanner's state.
    expect(substitute('log.info("the \\"contracts\\" folder"); const contract = 1;')).toBe(
      'log.info("the \\"vendor-papers\\" folder"); const vendorPaper = 1;',
    );
    // Template literals are string context; code resumes after the closing backtick.
    expect(substitute("`re: contracts-${id}`; const contractX = id;")).toBe("`re: vendor-papers-${id}`; const vendorPaperX = id;");
    // Block comments are string context.
    expect(substitute("/* contracts */ const contracts;")).toBe("/* vendor-papers */ const vendorPapers;");
    // Schema constants are code positions — underscore screaming form.
    expect(substitute("const SCHEMA = CONTRACT_REF_SCHEMA;")).toBe("const SCHEMA = VENDOR_PAPER_REF_SCHEMA;");
    // Paired quoted key: the bracket string and the object literal key must
    // produce the SAME form or the scenario input record unwires.
    expect(substitute('const contract = scenario.input["contract"];')).toBe('const vendorPaper = scenario.input["vendorPaper"];');
    // Template-literal interpolations are CODE — the exact runtime crash:
    // `state.vendor-paper.subject` parses as subtraction and throws
    // "paper is not defined". Member chains inside ${...} stay code.
    expect(substitute("subject: `${destination.subject}${state.contract.subject}`,")).toBe(
      "subject: `${destination.subject}${state.vendorPaper.subject}`,",
    );
    // Brace-depth tracking: nested object literals don't end the interpolation early.
    expect(substitute("body: `${JSON.stringify({ contract })}`,")).toBe("body: `${JSON.stringify({ vendorPaper })}`,");
  });

  it("markdown fenced code follows code rules, prose follows the declared forms", () => {
    const vendorPapers = deriveNameForms("vendor-papers");
    const substitute = (text: string): string => substituteSource(text, "README.md", tokens, vendorPapers);
    expect(substitute("the contracts pack\n\n```ts\nconst contract = 1;\n```\n\nsee contracts\n")).toBe(
      "the vendor-papers pack\n\n```ts\nconst vendorPaper = 1;\n```\n\nsee vendor-papers\n",
    );
  });
});
