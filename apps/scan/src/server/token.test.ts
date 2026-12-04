// The token IS the stateless scan's storage and its only credential surface —
// pin the codec: round-trips, tamper-resistance, version rejection, and the
// exact state semantics the wizard and report rely on.
import { describe, expect, it } from "vitest";
import type { TriageInput, WorkflowDiagnosis } from "@speedai/scan-rubric";
import { TokenCodec, type ScanState } from "./token.ts";

const codec = new TokenCodec("deployment-secret");
const otherCodec = new TokenCodec("different-secret");

const stage1: TriageInput = {
  industry: "legal",
  weeklyHours: 25,
  consequence: "binding",
  rules: "partial",
  authority: "human-exceptions",
  workflowName: "intake",
};

const workflow: WorkflowDiagnosis = {
  name: "intake",
  trigger: "new client email",
  steps: 6,
  volumePerWeek: 40,
  minutesPerCase: 25,
  errorCost: "moderate",
  rulesWritable: "partial",
  systemOfRecord: "practice system",
  errorDetection: "caught-in-review",
  reversibility: "easily",
};

const state: ScanState = { v: 1, stage1, stage2: [workflow], status: "reviewed", email: "client@example.test", consent: true, submittedAt: "2026-12-04T00:00:00.000Z" };

describe("TokenCodec", () => {
  it("round-trips full state", () => {
    expect(codec.decode(codec.encode(state))).toEqual(state);
  });

  it("round-trips a minimal draft", () => {
    const draft: ScanState = { v: 1, stage1, stage2: [], status: "draft" };
    expect(codec.decode(codec.encode(draft))).toEqual(draft);
  });

  it("rejects tampered payloads", () => {
    const token = codec.encode(state);
    const dot = token.indexOf(".");
    const payload = token.slice(0, dot);
    const signature = token.slice(dot + 1);
    const tamperedPayload = payload.slice(0, -2) + (payload.endsWith("A") ? "BB" : "AA");
    expect(codec.decode(`${tamperedPayload}.${signature}`)).toBeNull();
  });

  it("rejects tokens signed with a different key", () => {
    expect(otherCodec.decode(codec.encode(state))).toBeNull();
  });

  it("rejects garbage without throwing", () => {
    expect(codec.decode("")).toBeNull();
    expect(codec.decode("no-signature")).toBeNull();
    expect(codec.decode(".abc")).toBeNull();
  });

  it("rejects unknown envelope versions", () => {
    const future = { ...state, v: 2 } as unknown as ScanState;
    const token = codec.encode(future);
    // Re-signing a v2 payload with this codec still verifies the MAC but the
    // decode must refuse the version — hand-build the v2 token to prove it.
    expect(codec.decode(token)).toBeNull();
  });
});
