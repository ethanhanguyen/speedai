// Resume tokens are the scan's only credential surface — pin their behavior:
// sign→verify round-trips, tampering fails closed, ephemeral posture is explicit.
import { describe, expect, it } from "vitest";
import { TokenSigner } from "./token.ts";

describe("TokenSigner", () => {
  it("round-trips a signed id", () => {
    const signer = new TokenSigner("deployment-secret");
    const token = signer.sign("3f8c9a1e-0000-4000-8000-000000000001");
    expect(signer.verify(token)).toBe("3f8c9a1e-0000-4000-8000-000000000001");
  });

  it("rejects tampered payloads", () => {
    const signer = new TokenSigner("deployment-secret");
    const token = signer.sign("3f8c9a1e-0000-4000-8000-000000000001");
    const tampered = token.slice(0, -1) + (token.endsWith("0") ? "1" : "0");
    expect(signer.verify(tampered)).toBeNull();
  });

  it("rejects tokens signed with a different key", () => {
    const token = new TokenSigner("key-a").sign("3f8c9a1e-0000-4000-8000-000000000002");
    expect(new TokenSigner("key-b").verify(token)).toBeNull();
  });

  it("rejects garbage without throwing", () => {
    const signer = new TokenSigner("deployment-secret");
    expect(signer.verify("")).toBeNull();
    expect(signer.verify("no-signature")).toBeNull();
    expect(signer.verify(".abc")).toBeNull();
  });

  it("states the ephemeral posture when no secret is configured", () => {
    expect(new TokenSigner(undefined).productionReady).toBe(false);
    expect(new TokenSigner("deployment-secret").productionReady).toBe(true);
  });
});
