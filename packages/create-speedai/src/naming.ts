// Pack-name handling for create-speedai: input validation and the derived name
// forms the substitution engine and scaffold consume. Pure functions, unit-tested.
import { z } from "zod";

/** A workspace pack name: kebab-case, starts with a letter, no trailing hyphen. */
export const PackNameSchema = z
  .string()
  .min(2)
  .max(40)
  .regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/, "must be kebab-case — lowercase letters and digits, single hyphens between parts");

/** A display/branding name: non-empty, bounded, no control characters. */
export const DisplayNameSchema = z.string().min(1).max(80).regex(/^\P{C}+$/u, "must be printable text without control characters");

/** A brand color as a hex triple (#rrggbb) — validated, not guessed at runtime. */
export const BrandColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, "must be a hex color like #2563eb");

export interface NameForms {
  /** kebab-case — package dirs, workflow names, config slice keys. */
  kebab: string;
  /** PascalCase — identifiers (GrantsConfig, createGrantsWorkflow). */
  pascal: string;
  /** Pascal-with-hyphens ("Vendor-Paper") — the string-position twin of the kebab form: same letters, only case differs. */
  pascalKebab: string;
  /** SCREAMING_SNAKE — schema constants (code positions). */
  scream: string;
  /** camelCase (lowercase-first pascal) — the pack word embedded mid-identifier (contractsGraders). */
  camel: string;
  /** SCREAMING-HYPHEN — the uppercase twin of the kebab form, for string positions (doc text vs patterns must stay case-insensitively equal). */
  screamKebab: string;
  /** Singular kebab ("grants" → "grant"); singular names reuse themselves. */
  kebabSing: string;
  /** Singular Pascal. */
  pascalSing: string;
  /** Singular Pascal-with-hyphens (string positions). */
  pascalKebabSing: string;
  /** Singular SCREAMING_SNAKE (code positions). */
  screamSing: string;
  /** Singular camelCase (contractId). */
  camelSing: string;
  /** Singular SCREAMING-HYPHEN (string positions). */
  screamKebabSing: string;
}

/** Derive every name form the scaffold needs from the validated kebab name. */
export function deriveNameForms(kebab: string): NameForms {
  const pascal = kebab
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
  const camel = pascal.charAt(0).toLowerCase() + pascal.slice(1);
  const scream = kebab
    .split("-")
    .map((part) => part.toUpperCase())
    .join("_");
  // String-position twins of the kebab form keep the SAME letters and hyphens,
  // only the case differs — string pairs the pack matches case-insensitively
  // (a doc heading "Contract type: NDA" vs a config regex "contract type:",
  // or "CONTRACT TYPE" vs "contract type") stay matched after substitution,
  // which separator-changing forms (VendorPaper, VENDOR_PAPER) would break.
  const pascalKebab = kebab
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("-");
  const screamKebab = kebab.toUpperCase();
  // Singular derivation: a plural name drops its trailing "s" ("grants" →
  // "grant"); a singular name reuses itself for both forms. Packs generated
  // from the contracts base substitute their singular word with these.
  const singular = kebab.endsWith("s") ? kebab.slice(0, -1) : kebab;
  const pascalSing = pascal.endsWith("s") ? pascal.slice(0, -1) : pascal;
  const screamSing = scream.endsWith("S") ? scream.slice(0, -1) : scream;
  const pascalKebabSing = pascalKebab.endsWith("s") ? pascalKebab.slice(0, -1) : pascalKebab;
  return {
    kebab,
    pascal,
    pascalKebab,
    scream,
    camel,
    screamKebab,
    kebabSing: singular,
    pascalSing,
    pascalKebabSing,
    screamSing,
    camelSing: pascalSing.charAt(0).toLowerCase() + pascalSing.slice(1),
    screamKebabSing: singular.toUpperCase(),
  };
}
