// create-speedai — the pack scaffolding CLI (M5c). Public surface: the naming
// forms, the base-pack registry, the substitution engine, and the scaffold.
// The CLI entry (cli.ts) is the bin's concern; everything here is library code
// the unit tests exercise directly.
export { BASE_PACKS, findBasePack } from "./bases.ts";
export { BrandColorSchema, DisplayNameSchema, PackNameSchema, deriveNameForms, type NameForms } from "./naming.ts";
export { ScaffoldError, defaultBrandColor, scaffoldPack, workspacePackageNames, type ScaffoldOptions, type ScaffoldResult } from "./scaffold.ts";
export { applySubstitutions, scanSpans, substitutePath, substituteSource, type BasePack, type TokenSpec } from "./substitute.ts";
