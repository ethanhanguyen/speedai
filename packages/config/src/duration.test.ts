// Duration parser tests: the single vocabulary for every configured window.
import { describe, expect, it } from "vitest";
import { parseDurationMs } from "./duration.ts";

describe("parseDurationMs", () => {
  it("parses every supported unit", () => {
    expect(parseDurationMs("45s")).toBe(45_000);
    expect(parseDurationMs("90m")).toBe(5_400_000);
    expect(parseDurationMs("24h")).toBe(86_400_000);
    expect(parseDurationMs("30d")).toBe(2_592_000_000);
  });

  it("accepts surrounding whitespace", () => {
    expect(parseDurationMs(" 6h ")).toBe(21_600_000);
  });

  it("fails loudly on unsupported shapes — never a silent default", () => {
    expect(() => parseDurationMs("24")).toThrow(/invalid duration/);
    expect(() => parseDurationMs("24h30m")).toThrow(/invalid duration/);
    expect(() => parseDurationMs("half a day")).toThrow(/invalid duration/);
    expect(() => parseDurationMs("")).toThrow(/invalid duration/);
  });
});
