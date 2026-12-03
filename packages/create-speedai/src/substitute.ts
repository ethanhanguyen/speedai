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
export function applySubstitutions(text: string, tokens: readonly TokenSpec[], forms: NameForms, inStringOrComment = true): string {
  let result = text;
  const ordered = [...tokens].sort((a, b) => b.from.length - a.from.length);
  for (const token of ordered) {
    const pattern = token.wordEndOnly ? `${escapeRegExp(token.from)}(?![a-z])` : escapeRegExp(token.from);
    result = result.replace(new RegExp(pattern, "g"), (match: string, offset: number, whole: string) => {
      // A quote-wrapped token (a paired quoted key like "contract") must keep
      // its delimiters — the substitution replaces the inner word only.
      const wrapped = match.length >= 2 && match.startsWith('"') && match.endsWith('"') && token.from.startsWith('"') && token.from.endsWith('"');
      const replace = (value: string): string => (wrapped ? `"${value}"` : value);
      if (!inStringOrComment) {
        // Code position — identifier-safe forms only (a hyphen here is a syntax error).
        if (token.target === "kebab") {
          return replace(forms.camel);
        }
        if (token.target === "kebabSing") {
          return replace(forms.camelSing);
        }
        return replace(forms[token.target]);
      }
      // String/comment position — the declared form, except the Pascal and
      // screaming tokens take their case-preserving kebab-letter twins so
      // case-insensitive string pairs (doc text vs config patterns, owner
      // replies vs the same patterns) stay matched; and a camelCase-embedded
      // occurrence still references an identifier, so it takes the camel form.
      const next = whole.charAt(offset + match.length);
      if (IDENTIFIER_NEXT_CHAR.test(next)) {
        if (token.target === "kebab") {
          return replace(forms.camel);
        }
        if (token.target === "kebabSing") {
          return replace(forms.camelSing);
        }
      }
      if (token.target === "pascal") {
        return replace(forms.pascalKebab);
      }
      if (token.target === "pascalSing") {
        return replace(forms.pascalKebabSing);
      }
      if (token.target === "scream") {
        return replace(forms.screamKebab);
      }
      if (token.target === "screamSing") {
        return replace(forms.screamKebabSing);
      }
      return replace(forms[token.target]);
    });
  }
  return result;
}

/** A character after which the match is inside an identifier, not a name/prose position. */
const IDENTIFIER_NEXT_CHAR = /[A-Z0-9_$]/;

type FrameKind = "template" | "interp" | "single" | "double" | "line-comment" | "block-comment";

interface Frame {
  kind: FrameKind;
  /** Open-brace depth inside a template interpolation. */
  braceDepth: number;
}

/**
 * Split TypeScript source into (text, isStringOrComment) spans with a small
 * nesting-aware scanner. Frame kinds: template literals (backticks), their
 * `${...}` interpolations (CODE — brace-depth tracked so nested objects don't
 * end the interpolation early), quoted strings with escapes, and line/block
 * comments. The packs' sources use no regex literals whose body could spoof a
 * quote; a mis-scanned span fails loudly at generated-pack typecheck, not
 * silently.
 */
export function scanSpans(text: string): { text: string; inStringOrComment: boolean }[] {
  const spans: { text: string; inStringOrComment: boolean }[] = [];
  const stack: Frame[] = [];
  let start = 0;
  const stringOrCommentNow = (): boolean => {
    const top = stack[stack.length - 1];
    return top !== undefined && top.kind !== "interp";
  };
  const pushSpan = (end: number): void => {
    if (end > start) {
      spans.push({ text: text.slice(start, end), inStringOrComment: stringOrCommentNow() });
    }
  };
  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index);
    const next = text.charAt(index + 1);
    const top = stack[stack.length - 1];
    const kind = top?.kind;
    if (kind === "single" || kind === "double") {
      if (char === "\\") {
        index += 1;
      } else if (char === (kind === "single" ? "'" : '"')) {
        pushSpan(index + 1);
        stack.pop();
        start = index + 1;
      }
      continue;
    }
    if (kind === "line-comment") {
      if (char === "\n") {
        pushSpan(index);
        stack.pop();
        start = index;
      }
      continue;
    }
    if (kind === "block-comment") {
      if (char === "*" && next === "/") {
        pushSpan(index + 2);
        stack.pop();
        index += 1;
        start = index + 1;
      }
      continue;
    }
    if (kind === "template") {
      if (char === "\\") {
        index += 1;
      } else if (char === "`") {
        pushSpan(index + 1);
        stack.pop();
        start = index + 1;
      } else if (char === "$" && next === "{") {
        // The template span carries the "${" delimiter; the interpolation's
        // code span starts after it — nothing between spans is dropped.
        pushSpan(index + 2);
        stack.push({ kind: "interp", braceDepth: 0 });
        index += 1;
        start = index + 1;
      }
      continue;
    }
    // Code — bare, or inside a template interpolation.
    const interp = kind === "interp" && top !== undefined ? top : undefined;
    if (interp !== undefined) {
      if (char === "{") {
        interp.braceDepth += 1;
      } else if (char === "}") {
        if (interp.braceDepth === 0) {
          // The code span ends before "}"; the "}" opens the next span
          // (template text again) — it must be emitted, not dropped.
          pushSpan(index);
          stack.pop();
          start = index;
          continue;
        }
        interp.braceDepth -= 1;
      }
    }
    if (char === "/" && next === "/") {
      pushSpan(index);
      stack.push({ kind: "line-comment", braceDepth: 0 });
      start = index;
    } else if (char === "/" && next === "*") {
      pushSpan(index);
      stack.push({ kind: "block-comment", braceDepth: 0 });
      start = index;
    } else if (char === "'") {
      pushSpan(index);
      stack.push({ kind: "single", braceDepth: 0 });
      start = index;
    } else if (char === '"') {
      pushSpan(index);
      stack.push({ kind: "double", braceDepth: 0 });
      start = index;
    } else if (char === "`") {
      pushSpan(index);
      stack.push({ kind: "template", braceDepth: 0 });
      start = index;
    }
  }
  pushSpan(text.length);
  return spans;
}

/**
 * Substitute one generated source file. In TypeScript sources, code positions
 * take identifier-safe forms (a bare `const contract =` must become
 * `const vendorPaper =`, never `vendor-paper`); string and comment positions
 * take the declared forms (the config slice key `workflow["contracts"]`, the
 * workflow names, the prose). Non-TS files (README, JSON) are all
 * string/comment context; markdown fenced code blocks are code context.
 */
export function substituteSource(text: string, fileName: string, tokens: readonly TokenSpec[], forms: NameForms): string {
  if (!fileName.endsWith(".ts")) {
    if (fileName.endsWith(".md")) {
      return substituteMarkdown(text, tokens, forms);
    }
    return applySubstitutions(text, tokens, forms);
  }
  return scanSpans(text)
    .map((span) => applySubstitutions(span.text, tokens, forms, span.inStringOrComment))
    .join("");
}

/** Markdown: fenced code blocks follow the code rules, everything else the prose rules. */
function substituteMarkdown(text: string, tokens: readonly TokenSpec[], forms: NameForms): string {
  const lines = text.split("\n");
  let inFence = false;
  return lines
    .map((line) => {
      if (line.trimStart().startsWith("```")) {
        inFence = !inFence;
        return applySubstitutions(line, tokens, forms, false);
      }
      return applySubstitutions(line, tokens, forms, !inFence);
    })
    .join("\n");
}

/** Substitute the pack word in a relative path (every segment renamed). */
export function substitutePath(relativePath: string, tokens: readonly TokenSpec[], forms: NameForms): string {
  return relativePath
    .split("/")
    .map((segment) => applySubstitutions(segment, tokens, forms))
    .join("/");
}
