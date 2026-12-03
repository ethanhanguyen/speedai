// Scaffold unit tests (M5c), hermetic: a minimal fake workspace in a temp dir
// exercises the real scaffold engine — file walk, substitution, root-script
// injection, the overrides example, and every rejection path. No real pack is
// copied and no git state is touched (commit: false).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { deriveNameForms } from "./naming.ts";
import { ScaffoldError, scaffoldPack, workspacePackageNames } from "./scaffold.ts";
import type { BasePack } from "./substitute.ts";

const FAKE_BASE: BasePack = {
  id: "fakebase",
  sourceDir: "workflows/fakebase",
  summary: "fake base for scaffold tests",
  tokens: [
    { from: "Fakebase", target: "pascal" },
    { from: "fakebase", target: "kebab" },
  ],
};

function makeFakeRepo(): string {
  const root = join(tmpdir(), `create-speedai-test-${String(process.pid)}-${String(Date.now())}-${Math.random().toString(36).slice(2)}`);
  mkdirSync(join(root, "workflows", "fakebase", "src"), { recursive: true });
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({ name: "fixture", scripts: { lint: "eslint .", "harness:alpha": "pnpm --filter @speedai-workflows/alpha harness" } }, null, 2) + "\n",
  );
  writeFileSync(
    join(root, "workflows", "fakebase", "package.json"),
    JSON.stringify({ name: "@speedai-workflows/fakebase", scripts: { harness: "tsx src/harness.ts" } }, null, 2) + "\n",
  );
  writeFileSync(
    join(root, "workflows", "fakebase", "src", "config.ts"),
    'const slice = settings.workflow["fakebase"] ?? {};\nexport function loadFakebaseConfig(): string { return "fakebase"; }\n',
  );
  writeFileSync(join(root, "workflows", "fakebase", "README.md"), "# workflows/fakebase — the fake base pack\n");
  return root;
}

function scaffold(root: string, name: string = "grants"): { logs: string[] } {
  const logs: string[] = [];
  const packForms = deriveNameForms(name);
  scaffoldPack({ repoRoot: root, base: FAKE_BASE, forms: packForms, displayName: "Grants Triage", primaryColor: "#123456", commit: false, log: (m) => logs.push(m) });
  return { logs };
}

describe("scaffoldPack", () => {
  it("copies the base pack with content and paths substituted", () => {
    const root = makeFakeRepo();
    scaffold(root);
    const config = readFileSync(join(root, "workflows", "grants", "src", "config.ts"), "utf8");
    expect(config).toContain('settings.workflow["grants"]');
    expect(config).toContain("loadGrantsConfig");
    expect(config).not.toContain("fakebase");
    expect(config).not.toContain("Fakebase");
    expect(readFileSync(join(root, "workflows", "grants", "package.json"), "utf8")).toContain("@speedai-workflows/grants");
    expect(existsSync(join(root, "workflows", "grants", "README.md"))).toBe(true);
  });

  it("excludes runtime data and tooling output from the template", () => {
    const root = makeFakeRepo();
    mkdirSync(join(root, "workflows", "fakebase", ".artifacts", "fakebase"), { recursive: true });
    writeFileSync(join(root, "workflows", "fakebase", ".artifacts", "fakebase", "hash"), "runtime data");
    mkdirSync(join(root, "workflows", "fakebase", "node_modules"), { recursive: true });
    writeFileSync(join(root, "workflows", "fakebase", "node_modules", "junk.ts"), "junk");
    scaffold(root);
    expect(existsSync(join(root, "workflows", "grants", ".artifacts"))).toBe(false);
    expect(existsSync(join(root, "workflows", "grants", "node_modules"))).toBe(false);
  });

  it("injects the root harness script after the last harness:* key, preserving the rest", () => {
    const root = makeFakeRepo();
    scaffold(root);
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { scripts: Record<string, string> };
    const keys = Object.keys(pkg.scripts);
    expect(pkg.scripts["harness:grants"]).toBe("pnpm --filter @speedai-workflows/grants harness");
    expect(keys.indexOf("harness:grants")).toBeGreaterThan(keys.indexOf("harness:alpha"));
    expect(keys.indexOf("lint")).toBe(0);
  });

  it("writes the branding override example with the given display name and color", () => {
    const root = makeFakeRepo();
    scaffold(root);
    const example = JSON.parse(readFileSync(join(root, "workflows", "grants", "speedai.overrides.example.json"), "utf8")) as {
      console: { theme: { appName: string; primaryColor: string } };
    };
    expect(example.console.theme.appName).toBe("Grants Triage");
    expect(example.console.theme.primaryColor).toBe("#123456");
  });

  it("reports progress through the log sink (no silent steps)", () => {
    const root = makeFakeRepo();
    const { logs } = scaffold(root);
    expect(logs.some((line) => line.includes("base pack: fakebase"))).toBe(true);
    expect(logs.some((line) => line.includes('added "harness:grants"'))).toBe(true);
  });

  it("refuses an existing target directory", () => {
    const root = makeFakeRepo();
    scaffold(root);
    expect(() => scaffold(root)).toThrow(ScaffoldError);
    expect(() => scaffold(root)).toThrow(/already exists/);
  });

  it("refuses a pack name that collides with an existing workspace package", () => {
    const root = makeFakeRepo();
    mkdirSync(join(root, "apps", "alpha"), { recursive: true });
    writeFileSync(join(root, "apps", "alpha", "package.json"), JSON.stringify({ name: "@speedai-workflows/alpha" }, null, 2) + "\n");
    expect(workspacePackageNames(root)).toContain("@speedai-workflows/alpha");
    expect(() => scaffold(root, "alpha")).toThrow(/already exists/);
  });
});
