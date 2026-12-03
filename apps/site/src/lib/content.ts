// Repository-relative content access for the docs mirror and changelog.
// The site resolves the workspace root at request time by walking up until it
// finds the pnpm-workspace marker, so `pnpm dev`, `next build`/`next start`,
// and a Docker image launched from the repo root all behave the same.
import fs from "node:fs";
import path from "node:path";

export const DOCS_MIRROR = [
  "vision.md",
  "architecture.md",
  "modules.md",
  "workflows.md",
  "roadmap.md",
  "deploy.md",
  "authoring-a-workflow.md",
  "pack-author-tutorial.md",
] as const;

const REPO_URL = "https://github.com/ethanhanguyen/speedai";

export function repoRoot(start: string = process.cwd()): string {
  let dir = path.resolve(start);
  for (;;) {
    if (fs.existsSync(path.join(dir, "pnpm-workspace.yaml"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) throw new Error(`repo root not found above ${start}`);
    dir = parent;
  }
}

/** Title of a mirrored doc: the first `# ` heading, else the slug. */
function docTitle(markdown: string, slug: string): string {
  const heading = markdown.split("\n").find((line) => line.startsWith("# "));
  return heading ? heading.replace(/^#\s+/, "").trim() : slug;
}

export type MirroredDoc = { slug: string; title: string };

export function listMirroredDocs(): MirroredDoc[] {
  const docsDir = path.join(repoRoot(), "docs");
  return DOCS_MIRROR.flatMap((file) => {
    const slug = file.replace(/\.md$/, "");
    const full = path.join(docsDir, file);
    if (!fs.existsSync(full)) return [];
    const title = docTitle(fs.readFileSync(full, "utf8"), slug);
    return [{ slug, title }];
  });
}

export function readMirroredDoc(slug: string): { title: string; markdown: string } | null {
  const file = `${slug}.md`;
  if (!(DOCS_MIRROR as readonly string[]).includes(file)) return null;
  const full = path.join(repoRoot(), "docs", file);
  if (!fs.existsSync(full)) return null;
  const markdown = fs.readFileSync(full, "utf8");
  return { title: docTitle(markdown, slug), markdown };
}

/** GitHub permalink for a doc at the current checkout (viewer, not raw). */
export function docSourceUrl(slug: string): string {
  return `${REPO_URL}/blob/main/docs/${slug}.md`;
}

export type ChangesetEntry = { file: string; kind: string; packages: string[]; summary: string };

/**
 * The changelog is the repo's `.changeset` directory, rendered — the same
 * source `changeset version` consumes. No parallel changelog file that could
 * drift from the changesets.
 */
export function listChangesets(): ChangesetEntry[] {
  const dir = path.join(repoRoot(), ".changeset");
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((file) => file.endsWith(".md") && file !== "README.md")
    .sort()
    .flatMap((file) => {
      const raw = fs.readFileSync(path.join(dir, file), "utf8");
      const frontmatterMatch = raw.match(/^---\n([\s\S]*?)\n---\n?/);
      if (!frontmatterMatch) return [];
      const frontmatter = frontmatterMatch[1];
      if (frontmatter === undefined) return [];
      const packages = [...frontmatter.matchAll(/^['"]?([\w@/.-]+)['"]?:\s*(major|minor|patch)/gm)]
        .map((match) => match[1])
        .filter((name): name is string => name !== undefined);
      if (packages.length === 0) return [];
      const body = raw.slice(frontmatterMatch[0].length).trim();
      const firstLine = body.split("\n")[0];
      const summary = (firstLine ?? "").replace(/^\s*-\s*/, "");
      const kind = /major/.test(frontmatter) ? "major" : /minor/.test(frontmatter) ? "minor" : "patch";
      return [{ file, kind, packages, summary }];
    });
}

export { REPO_URL };
