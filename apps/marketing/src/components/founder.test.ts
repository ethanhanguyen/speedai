// Source contract for the founder band's outbound links. The band is a server
// component; rendering it here would pull the React/Next tree into the root
// vitest config, so the contract pins the source instead — the same spirit as
// the repo's wiring checks. What matters: the Medium profile is linked at all,
// opens in a new tab with the same safe rel attributes as its siblings, shares
// their exact styling, and is labeled as writing rather than social proof.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SOURCE = readFileSync(fileURLToPath(new URL("./founder.tsx", import.meta.url)), "utf8");

const CANONICAL_PROFILE = "https://medium.com/@ethanhanguyen";
const SIBLING_HREFS = ["href={LINKEDIN}", "href={MEDIUM}", "href={REPO}"] as const;
const LINK_CLASS = "text-amber-400 underline underline-offset-4 hover:text-amber-300";

function anchors(): string[] {
  return [...SOURCE.matchAll(/<a\b[\s\S]*?<\/a>/g)].map((match) => match[0] ?? "");
}

function anchorFor(href: (typeof SIBLING_HREFS)[number]): string {
  const anchor = anchors().find((candidate) => candidate.includes(href));
  expect(anchor, `expected an anchor for ${href} in founder.tsx`).toBeDefined();
  return anchor ?? "";
}

describe("founder band outbound links", () => {
  it("links the canonical Medium profile", () => {
    expect(SOURCE).toContain(`const MEDIUM = "${CANONICAL_PROFILE}";`);
    expect(anchors().some((anchor) => anchor.includes("href={MEDIUM}"))).toBe(true);
  });

  it("every external link opens in a new tab with safe rel attributes", () => {
    for (const href of SIBLING_HREFS) {
      const anchor = anchorFor(href);
      expect(anchor).toContain('target="_blank"');
      expect(anchor).toContain('rel="noopener noreferrer"');
    }
  });

  it("the Medium link shares the exact styling of its sibling links", () => {
    for (const href of SIBLING_HREFS) {
      expect(anchorFor(href)).toContain(`className="${LINK_CLASS}"`);
    }
  });

  it("labels the Medium link as writing, not social proof", () => {
    // The profile is new (single-digit followers), so the label frames the
    // click as an archive of the founder's writing — the destination
    // impression should come from the posts, not the follower count.
    expect(anchorFor("href={MEDIUM}")).toMatch(/>\s*Medium — I write what shipped\s*</);
  });
});
