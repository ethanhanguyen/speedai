// Source contract for the header nav and footer contact (layout.tsx is the
// root layout; rendering it in vitest would pull the React/Next tree into the
// root config, so the contract pins the source — same spirit as the repo's
// wiring checks and founder.test.ts). What matters: the Medium button is a
// first-class sibling of the GitHub button (same classes, same safe rel
// attributes, inline icon, ordered before GitHub so the business proof stays
// closest to the CTA), and the footer contact is the company mailbox only.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SOURCE = readFileSync(fileURLToPath(new URL("./layout.tsx", import.meta.url)), "utf8");

const CANONICAL_PROFILE = "https://medium.com/@ethanhanguyen";
const COMPANY_EMAIL = "hoang@speedaitech.com";
const BUTTON_CLASS = "flex items-center gap-1.5 rounded-md border border-zinc-700 px-3 py-1.5 text-zinc-200 hover:border-zinc-500";

function anchors(): string[] {
  return [...SOURCE.matchAll(/<a\b[\s\S]*?<\/a>/g)].map((match) => match[0] ?? "");
}

function mediumButton(): string {
  const anchor = anchors().find((candidate) => candidate.includes("href={MEDIUM}"));
  expect(anchor, "expected a Medium button in the header nav").toBeDefined();
  return anchor ?? "";
}

function githubButton(): string {
  const anchor = anchors().find((candidate) => candidate.includes("href={REPO}") && candidate.includes("GitHub"));
  expect(anchor, "expected the GitHub button in the header nav").toBeDefined();
  return anchor ?? "";
}

describe("header nav buttons", () => {
  it("links the canonical Medium profile", () => {
    expect(SOURCE).toContain(`const MEDIUM = "${CANONICAL_PROFILE}";`);
    expect(mediumButton()).toContain('target="_blank"');
    expect(mediumButton()).toContain('rel="noopener noreferrer"');
  });

  it("the Medium button is styled identically to the GitHub button", () => {
    expect(mediumButton()).toContain(`className="${BUTTON_CLASS}"`);
    expect(githubButton()).toContain(`className="${BUTTON_CLASS}"`);
  });

  it("the Medium icon is inline and hidden from assistive tech like its sibling", () => {
    for (const button of [mediumButton(), githubButton()]) {
      expect(button).toContain("<svg");
      expect(button).toContain('className="h-4 w-4 fill-current"');
      expect(button).toContain('aria-hidden="true"');
    }
  });

  it("orders Medium before GitHub so the business proof sits closest to the CTA", () => {
    expect(SOURCE.indexOf(mediumButton())).toBeLessThan(SOURCE.indexOf(githubButton()));
  });
});

describe("footer contact email", () => {
  it("uses the company mailbox, never the personal address", () => {
    expect(SOURCE).toContain(`const CONTACT_EMAIL = "${COMPANY_EMAIL}";`);
    expect(SOURCE).not.toContain("ethan.hanguyen@gmail.com");
  });

  it("the mailto target and the visible text are the same address", () => {
    expect(SOURCE).toContain("mailto:${CONTACT_EMAIL}");
    // Once in the href, once as the visible label.
    const uses = [...SOURCE.matchAll(/\{CONTACT_EMAIL\}/g)].length;
    expect(uses).toBeGreaterThanOrEqual(2);
  });
});
