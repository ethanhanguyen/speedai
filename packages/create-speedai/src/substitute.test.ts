// Substitution unit tests (M5c): the real base-pack token lists, exercised
// against every touchpoint the packs actually use — config slice keys,
// camelCase-embedded identifiers, workflow names, schema constants, prose, and
// path segments. These tests are the guard that a generated pack's config
// precedence chain targets ITS slice, not the base pack's (no silent mis-wiring).
import { describe, expect, it } from "vitest";
import { findBasePack } from "./bases.ts";
import { deriveNameForms } from "./naming.ts";
import { applySubstitutions, substitutePath } from "./substitute.ts";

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
    expect(apply("workflow.dealflow.nextStepFor")).toBe("workflow.grants.nextStepFor");
  });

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
    expect(apply('settings.workflow["dealflow"]')).toBe('settings.workflow["deal-desk"]');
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

  it("renames plurals everywhere they embed", () => {
    expect(apply('settings.workflow["contracts"]')).toBe('settings.workflow["ndas"]');
    expect(apply("createContractsWorkflow")).toBe("createNdasWorkflow");
    expect(apply('"contracts-review" | "contracts-baseline"')).toBe('"ndas-review" | "ndas-baseline"');
    expect(apply("@speedai-workflows/contracts")).toBe("@speedai-workflows/ndas");
  });

  it("renames the singular word including camelCase suffixes", () => {
    expect(apply("submitContract(contractId)")).toBe("submitNda(ndaId)");
    expect(apply("CONTRACT_REF_SCHEMA")).toBe("NDA_REF_SCHEMA");
    expect(apply("ContractsConfigSchema")).toBe("NdasConfigSchema");
    expect(apply('decisionGrader("contract-decision")')).toBe('decisionGrader("nda-decision")');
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
    const apply = (text: string): string => applySubstitutions(text, tokens, vendorPapers);
    expect(apply("contractsGraders, contractsScenarios")).toBe("vendorPapersGraders, vendorPapersScenarios");
    expect(apply("submitContract(contractId)")).toBe("submitVendorPaper(vendorPaperId)");
    expect(apply("CONTRACT_REF_SCHEMA")).toBe("VENDOR_PAPER_REF_SCHEMA");
    expect(apply('settings.workflow["contracts"]')).toBe('settings.workflow["vendor-papers"]');
    expect(apply('"contracts-review"')).toBe('"vendor-papers-review"');
  });
});
