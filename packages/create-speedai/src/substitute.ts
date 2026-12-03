// The substitution engine (M5c). There are NO stored template copies in this
// repo — that would duplicate the packs (invariant 2). The templates ARE the
// live packs: the scaffold reads a base pack's canonical sources and renames
// the pack word everywhere it appears — identifiers (DealflowConfig,
// contractId), config slice keys (settings.workflow["dealflow"]), workflow
// names (dealflow-triage), schema constants (CONTRACT_REF_SCHEMA), prose, and
// file names. One implementation of each pack concern remains.
import type { NameForms } from "./naming.ts";

export interface TokenSpec {
  /** The base-pack word to replace — exact text, case-sensitive. */
  from: string;
  /** Which derived form of the new pack name replaces it. */
  target: keyof NameForms;
  /**
   * When true the match must not be followed by a lowercase letter: "contract"
   * renames "contractId" but leaves prose like "contracting" untouched.
   */
  wordEndOnly?: boolean;
}

export interface BasePack {
  /** CLI identifier the user picks. */
  id: string;
  /** Source dir under the repo root — the canonical pack this template IS. */
  sourceDir: string;
  /** One-line description shown in the base-pack prompt. */
  summary: string;
  tokens: readonly TokenSpec[];
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Apply the substitution tokens to one text (source file content or a single
 * path segment). Longest `from` first, so plurals rewrite before singulars
 * ("Contracts" before "Contract") and no token re-matches another's output.
 *
 * Identifier-context awareness: a kebab-case replacement followed by an
 * identifier character (A-Z0-9_$) would inject a hyphen into an identifier
 * ("contractsGraders" → "vendor-papersGraders" — a syntax error). In that
 * position the camelCase form is substituted instead ("vendorPapersGraders").
 */
export function applySubstitutions(text: string, tokens: readonly TokenSpec[], forms: NameForms): string {
  let result = text;
  const ordered = [...tokens].sort((a, b) => b.from.length - a.from.length);
  for (const token of ordered) {
    const pattern = token.wordEndOnly ? `${escapeRegExp(token.from)}(?![a-z])` : escapeRegExp(token.from);
    result = result.replace(new RegExp(pattern, "g"), (match: string, offset: number, whole: string) => {
      const next = whole.charAt(offset + match.length);
      if (IDENTIFIER_NEXT_CHAR.test(next)) {
        if (token.target === "kebab") {
          return forms.camel;
        }
        if (token.target === "kebabSing") {
          return forms.camelSing;
        }
      }
      return forms[token.target];
    });
  }
  return result;
}

/** A character after which the match is inside an identifier, not a name/prose position. */
const IDENTIFIER_NEXT_CHAR = /[A-Z0-9_$]/;

/** Substitute the pack word in a relative path (every segment renamed). */
export function substitutePath(relativePath: string, tokens: readonly TokenSpec[], forms: NameForms): string {
  return relativePath
    .split("/")
    .map((segment) => applySubstitutions(segment, tokens, forms))
    .join("/");
}
