// Naming unit tests (M5c): validation and the derived forms the scaffold and
// substitution engine consume — including the singular derivation the
// contracts-base tokens rely on.
import { describe, expect, it } from "vitest";
import { BrandColorSchema, DisplayNameSchema, PackNameSchema, deriveNameForms } from "./naming.ts";

describe("PackNameSchema", () => {
  it.each(["grants", "deal-desk", "nda-review", "a1b2"])("accepts %s", (name) => {
    expect(PackNameSchema.safeParse(name).success).toBe(true);
  });

  it.each(["", "Grants", "-grants", "grants-", "gr--ants", "grants_", "a".repeat(41), "has space"])(
    "rejects %j",
    (name) => {
      expect(PackNameSchema.safeParse(name).success).toBe(false);
    },
  );
});

describe("DisplayNameSchema", () => {
  it("accepts printable text and rejects empty/control text", () => {
    expect(DisplayNameSchema.safeParse("Grants Triage").success).toBe(true);
    expect(DisplayNameSchema.safeParse("").success).toBe(false);
    expect(DisplayNameSchema.safeParse("bad\nname").success).toBe(false);
  });
});

describe("BrandColorSchema", () => {
  it("accepts hex triples only", () => {
    expect(BrandColorSchema.safeParse("#2563eb").success).toBe(true);
    expect(BrandColorSchema.safeParse("blue").success).toBe(false);
    expect(BrandColorSchema.safeParse("#2563e").success).toBe(false);
  });
});

describe("deriveNameForms", () => {
  it("derives all forms for a plural name (contracts-base singular tokens need them)", () => {
    expect(deriveNameForms("grants")).toEqual({
      kebab: "grants",
      pascal: "Grants",
      pascalKebab: "Grants",
      scream: "GRANTS",
      camel: "grants",
      screamKebab: "GRANTS",
      kebabSing: "grant",
      pascalSing: "Grant",
      pascalKebabSing: "Grant",
      screamSing: "GRANT",
      camelSing: "grant",
      screamKebabSing: "GRANT",
    });
  });

  it("derives all forms for a hyphenated plural name", () => {
    const forms = deriveNameForms("vendor-papers");
    expect(forms.pascal).toBe("VendorPapers");
    expect(forms.pascalKebab).toBe("Vendor-Papers");
    expect(forms.camel).toBe("vendorPapers");
    expect(forms.scream).toBe("VENDOR_PAPERS");
    expect(forms.screamKebab).toBe("VENDOR-PAPERS");
    expect(forms.kebabSing).toBe("vendor-paper");
    expect(forms.pascalSing).toBe("VendorPaper");
    expect(forms.pascalKebabSing).toBe("Vendor-Paper");
    expect(forms.camelSing).toBe("vendorPaper");
    expect(forms.screamKebabSing).toBe("VENDOR-PAPER");
  });

  it("reuses a singular name for both forms", () => {
    const forms = deriveNameForms("nda");
    expect(forms.kebabSing).toBe("nda");
    expect(forms.pascalSing).toBe("Nda");
    expect(forms.pascalKebabSing).toBe("Nda");
    expect(forms.screamSing).toBe("NDA");
    expect(forms.camelSing).toBe("nda");
    expect(forms.screamKebabSing).toBe("NDA");
  });
});
