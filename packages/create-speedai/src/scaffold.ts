// The scaffold engine (M5c): copies the base pack's canonical sources into a
// new workspace package with the pack word substituted everywhere, injects the
// root harness:<name> script (matching the existing root-script convention),
// writes the branding override example, and records the result in git —
// existing repo → one conventional commit; bare directory → git init first.
// Every step logs; every failure names the remedy. No silent paths (invariant 5).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import type { NameForms } from "./naming.ts";
import { substitutePath, substituteSource, type BasePack } from "./substitute.ts";

/** Suggested brand color for the generated overrides example — a named constant, not an inline value. */
const DEFAULT_BRAND_COLOR = "#2563eb";

/** Runtime data and tooling output never become template content. */
const COPY_EXCLUDED_DIRS = new Set(["node_modules", ".artifacts", ".turbo", "dist", "coverage"]);

export interface ScaffoldOptions {
  /** The pnpm workspace root (contains pnpm-workspace.yaml + package.json). */
  repoRoot: string;
  base: BasePack;
  forms: NameForms;
  displayName: string;
  primaryColor: string;
  /** Create the git record (commit in an existing repo, git init + commit in a bare one). */
  commit: boolean;
  /** Progress sink — the CLI passes its stdout writer; tests pass a collector. */
  log: (message: string) => void;
}

export interface ScaffoldResult {
  targetDir: string;
  filesWritten: string[];
  rootScriptAdded: string;
  overridesExample: string;
  gitAction: "committed" | "git-init-and-committed" | "skipped";
}

export class ScaffoldError extends Error {}

export function defaultBrandColor(): string {
  return DEFAULT_BRAND_COLOR;
}

/** Every workspace package name (packages/*, apps/*, workflows/*) — collision check. */
export function workspacePackageNames(repoRoot: string): string[] {
  const names: string[] = [];
  for (const group of ["packages", "apps", "workflows"]) {
    const groupDir = join(repoRoot, group);
    if (!existsSync(groupDir)) {
      continue;
    }
    for (const entry of readdirSync(groupDir)) {
      const pkgFile = join(groupDir, entry, "package.json");
      if (!existsSync(pkgFile)) {
        continue;
      }
      const parsed: unknown = JSON.parse(readFileSync(pkgFile, "utf8"));
      if (typeof parsed === "object" && parsed !== null && "name" in parsed && typeof parsed.name === "string") {
        names.push(parsed.name);
      }
    }
  }
  return names;
}

/** Relative paths of all template files under the base pack (excluded dirs skipped). */
function templateFiles(repoRoot: string, base: BasePack): string[] {
  const sourceDir = join(repoRoot, base.sourceDir);
  if (!existsSync(sourceDir)) {
    throw new ScaffoldError(`base pack "${base.id}" not found at ${base.sourceDir} — run create-speedai inside a Speed AI workspace checkout`);
  }
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir).sort()) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) {
        if (!COPY_EXCLUDED_DIRS.has(entry) && !entry.startsWith(".")) {
          walk(full);
        }
        continue;
      }
      files.push(relative(sourceDir, full));
    }
  };
  walk(sourceDir);
  return files;
}

/** Insert the harness script after the last existing harness:* key (readable scripts block). */
function addRootHarnessScript(repoRoot: string, forms: NameForms, log: (message: string) => void): string {
  const scriptName = `harness:${forms.kebab}`;
  const pkgPath = join(repoRoot, "package.json");
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { scripts?: Record<string, string> };
  if (pkg.scripts === undefined) {
    throw new ScaffoldError("root package.json has no scripts block — unexpected repo shape, stopping");
  }
  if (pkg.scripts[scriptName] !== undefined) {
    throw new ScaffoldError(`root package.json already defines "${scriptName}" — remove it before scaffolding this pack name`);
  }
  const entries = Object.entries(pkg.scripts);
  const lastHarnessIndex = entries.findLastIndex(([key]) => key.startsWith("harness:"));
  entries.splice(lastHarnessIndex + 1, 0, [scriptName, `pnpm --filter @speedai-workflows/${forms.kebab} harness`]);
  pkg.scripts = Object.fromEntries(entries);
  writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
  log(`updated root package.json: added "${scriptName}"`);
  return scriptName;
}

function writeOverridesExample(targetDir: string, displayName: string, primaryColor: string): string {
  // Branding lives in the workspace override layer (SPEEDAI_WORKSPACE_OVERRIDES
  // env JSON — packages/config is its only reader). The example file carries
  // it; the generated README and the tutorial explain how to apply it.
  const overrides = {
    console: {
      theme: {
        appName: displayName,
        primaryColor,
      },
    },
  };
  const fileName = "speedai.overrides.example.json";
  writeFileSync(join(targetDir, fileName), JSON.stringify(overrides, null, 2) + "\n");
  return fileName;
}

function runGit(args: readonly string[], cwd: string): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" });
}

function isInsideGitWorkTree(cwd: string): boolean {
  try {
    runGit(["rev-parse", "--show-toplevel"], cwd);
    return true;
  } catch {
    return false;
  }
}

function commitScaffold(repoRoot: string, forms: NameForms, base: BasePack, log: (message: string) => void): ScaffoldResult["gitAction"] {
  const message = `feat(workflows/${forms.kebab}): scaffold the ${forms.kebab} pack from ${base.id} (create-speedai)`;
  try {
    if (!isInsideGitWorkTree(repoRoot)) {
      log("no git repository found — running git init");
      runGit(["init"], repoRoot);
      runGit(["add", join("workflows", forms.kebab), "package.json"], repoRoot);
      runGit(["commit", "-m", message], repoRoot);
      return "git-init-and-committed";
    }
    runGit(["add", join("workflows", forms.kebab), "package.json"], repoRoot);
    runGit(["commit", "-m", message], repoRoot);
    return "committed";
  } catch (err) {
    // Loud, not silent: the scaffold itself succeeded; report exactly why git
    // could not record it and how to fix it.
    const detail = err instanceof Error ? err.message : String(err);
    log(`WARNING: the git record failed — the pack is scaffolded but not committed: ${detail.trim()}`);
    log(`Remedy: git add workflows/${forms.kebab} package.json && git commit (configure user.name/user.email if needed).`);
    return "skipped";
  }
}

export function scaffoldPack(options: ScaffoldOptions): ScaffoldResult {
  const { repoRoot, base, forms, displayName, primaryColor, commit, log } = options;
  const targetDir = join(repoRoot, "workflows", forms.kebab);
  if (existsSync(targetDir)) {
    throw new ScaffoldError(`workflows/${forms.kebab} already exists — pick another pack name`);
  }
  const candidatePackage = `@speedai-workflows/${forms.kebab}`;
  const collision = workspacePackageNames(repoRoot).find((name) => name === candidatePackage || name === forms.kebab);
  if (collision !== undefined) {
    throw new ScaffoldError(`a workspace package named "${collision}" already exists — pick another pack name`);
  }

  const files = templateFiles(repoRoot, base);
  log(`base pack: ${base.id} — ${String(files.length)} files`);
  const filesWritten: string[] = [];
  for (const file of files) {
    const targetRelative = substitutePath(file, base.tokens, forms);
    const sourceText = readFileSync(join(repoRoot, base.sourceDir, file), "utf8");
    const targetText = substituteSource(sourceText, targetRelative, base.tokens, forms);
    const targetPath = join(targetDir, targetRelative);
    mkdirSync(dirname(targetPath), { recursive: true });
    writeFileSync(targetPath, targetText);
    filesWritten.push(targetRelative);
  }
  log(`wrote ${String(filesWritten.length)} files into workflows/${forms.kebab}`);

  const rootScriptAdded = addRootHarnessScript(repoRoot, forms, log);
  const overridesExample = writeOverridesExample(targetDir, displayName, primaryColor);
  log(`wrote ${overridesExample} (branding via SPEEDAI_WORKSPACE_OVERRIDES)`);

  const gitAction = commit ? commitScaffold(repoRoot, forms, base, log) : "skipped";
  return { targetDir, filesWritten, rootScriptAdded, overridesExample, gitAction };
}
