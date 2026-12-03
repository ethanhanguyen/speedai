// create-speedai CLI entry (M5c): choose a base pack → name/branding → config
// scaffold → git record → first harness run instructions. Interactive when run
// on a TTY; every prompt has a flag equivalent so scripts and CI can drive it
// non-interactively. Failures are loud and actionable — never silent (invariant 5).
import { existsSync } from "node:fs";
import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline/promises";
import { join } from "node:path";
import { BASE_PACKS, findBasePack } from "./bases.ts";
import { BrandColorSchema, DisplayNameSchema, PackNameSchema, deriveNameForms } from "./naming.ts";
import { defaultBrandColor, scaffoldPack, workspacePackageNames } from "./scaffold.ts";

interface Flags {
  root?: string;
  base?: string;
  name?: string;
  display?: string;
  color?: string;
}

function parseFlags(argv: readonly string[]): Flags {
  const flags: Flags = {};
  const valueFlags = new Set(["root", "base", "name", "display", "color"]);
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (arg === "--") {
      continue; // pnpm forwards the conventional end-of-options separator verbatim
    }
    if (!arg.startsWith("--")) {
      throw new Error(`unexpected argument "${arg}" — create-speedai takes only --root, --base, --name, --display, --color`);
    }
    const key = arg.slice(2);
    if (!valueFlags.has(key)) {
      throw new Error(`unknown flag "--${key}" — expected one of ${[...valueFlags].map((flag) => `--${flag}`).join(", ")}`);
    }
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`flag --${key} needs a value`);
    }
    flags[key as keyof Flags] = value;
    index += 1;
  }
  return flags;
}

/** The pnpm workspace root: --root flag, else the first cwd (or ancestor) holding pnpm-workspace.yaml. */
function findRepoRoot(startDir: string): string {
  let dir = startDir;
  for (;;) {
    if (existsSync(join(dir, "pnpm-workspace.yaml"))) {
      return dir;
    }
    const parent = join(dir, "..");
    if (parent === dir) {
      throw new Error(
        "no pnpm workspace found here — run create-speedai from inside a Speed AI workspace checkout (or pass --root <path>). `pnpm create speedai` scaffolds INTO a workspace; it does not create a standalone project, because the generated pack builds on the workspace SDK.",
      );
    }
    dir = parent;
  }
}

interface Prompter {
  ask(question: string): Promise<string>;
}

function createPrompter(): Prompter {
  const rl = createInterface({ input: stdin, output: stdout });
  return { ask: (question) => rl.question(question) };
}

function parseValidated<T>(schema: { safeParse(value: string): { success: boolean; data?: T; error?: { issues: { message: string }[] } } }, raw: string, label: string): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success || parsed.data === undefined) {
    throw new Error(`${label} "${raw}" is invalid: ${parsed.error?.issues.map((issue) => issue.message).join("; ") ?? "rejected"}`);
  }
  return parsed.data;
}

async function main(): Promise<void> {
  const flags = parseFlags(process.argv.slice(2));
  const repoRoot = findRepoRoot(flags.root ?? process.cwd());
  console.log(`create-speedai — scaffolding a customized pack into ${repoRoot}`);
  console.log(`base packs available: ${BASE_PACKS.map((base) => base.id).join(", ")}`);

  const interactive = stdin.isTTY === true;

  const prompter = interactive ? createPrompter() : undefined;
  const ask = async (question: string): Promise<string> => {
    if (prompter === undefined) {
      throw new Error(`input needed for "${question}" but stdin is not a TTY — pass the matching --flag or run interactively`);
    }
    return prompter.ask(question);
  };

  let baseId = flags.base;
  if (baseId === undefined) {
    if (!interactive) {
      throw new Error("no --base given and stdin is not a TTY — pass --base <dealflow|contracts> (or run interactively)");
    }
    for (const base of BASE_PACKS) {
      console.log(`  ${base.id.padEnd(10)} ${base.summary}`);
    }
    baseId = await ask("base pack: ");
  }
  const base = findBasePack(baseId);
  if (base === undefined) {
    throw new Error(`unknown base pack "${baseId}" — expected one of ${BASE_PACKS.map((entry) => entry.id).join(", ")}`);
  }

  let kebab = flags.name === undefined ? undefined : parseValidated(PackNameSchema, flags.name, "pack name");
  if (kebab === undefined) {
    if (!interactive) {
      throw new Error("no --name given and stdin is not a TTY — pass --name <kebab-pack-name> (or run interactively)");
    }
    // Loud at the prompt, not after the write: reject collisions before scaffolding.
    for (;;) {
      const raw = await ask("pack name (kebab-case, e.g. grants): ");
      const parsed = PackNameSchema.safeParse(raw);
      if (!parsed.success) {
        console.log(`  invalid: ${parsed.error.issues.map((issue) => issue.message).join("; ")}`);
        continue;
      }
      const candidate = `@speedai-workflows/${parsed.data}`;
      const collision = workspacePackageNames(repoRoot).find((name) => name === candidate || name === parsed.data);
      if (collision !== undefined) {
        console.log(`  taken: a workspace package named "${collision}" already exists — pick another name`);
        continue;
      }
      kebab = parsed.data;
      break;
    }
  }
  const forms = deriveNameForms(kebab);

  let displayName = flags.display === undefined ? undefined : parseValidated(DisplayNameSchema, flags.display, "display name");
  if (displayName === undefined) {
    if (interactive) {
      const raw = await ask(`display name (shown in the console; default "${forms.pascal}"): `);
      displayName = raw.trim().length === 0 ? forms.pascal : parseValidated(DisplayNameSchema, raw.trim(), "display name");
    } else {
      displayName = forms.pascal;
    }
  }

  const primaryColor = flags.color === undefined ? defaultBrandColor() : parseValidated(BrandColorSchema, flags.color, "brand color");

  console.log(`\nscaffolding: base=${base.id} name=${forms.kebab} display="${displayName}" color=${primaryColor}`);
  const result = scaffoldPack({ repoRoot, base, forms, displayName, primaryColor, commit: true, log: (message) => console.log(`  ${message}`) });

  console.log("\ndone. next steps:");
  console.log("  1. pnpm install                          # link the new workspace package");
  console.log(`  2. pnpm harness:${forms.kebab}            # first harness run — must be green (zero API cost)`);
  console.log(`  3. customize: workflows/${forms.kebab}/src/config.ts — the pack's typed config slice is the customization surface`);
  console.log(`  4. branding: export SPEEDAI_WORKSPACE_OVERRIDES="$(cat workflows/${forms.kebab}/${result.overridesExample})" before starting the console`);
  console.log("\nfull guide: docs/pack-author-tutorial.md");
}

main().catch((err: unknown) => {
  console.error(`create-speedai: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
