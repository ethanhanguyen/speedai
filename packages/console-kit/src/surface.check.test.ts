// check:surface (invariant 4 — FRONTEND EXPRESSES BACKEND), real implementation
// as of M2b. Cross-references the event registry (packages/audit) against the
// console projection manifest (packages/console-kit):
//   1. Every manifest entry references event types that exist in the registry.
//   2. Every PUBLIC event type is rendered by ≥1 projection — no event the
//      backend can emit is invisible in the console.
//   3. Internal-only events are whitelisted explicitly and reported.
//   4. Every projection id is unique and its mode is a known mode.
// The whitelisted internal events are printed on every run so the whitelist
// itself stays visible, never silent.
import { describe, expect, it } from "vitest";
import { EVENT_REGISTRY, type AuditEventType } from "@speedai/audit";
import { INTERNAL_ONLY_EVENTS, PROJECTIONS } from "./manifest.ts";

describe("check:surface — the console expresses the audit log", () => {
  it("manifest entries only reference registered event types", () => {
    const problems = PROJECTIONS.flatMap((projection) =>
      projection.events.filter((type) => !(type in EVENT_REGISTRY)).map((type) => `${projection.id}: unknown event type "${type}"`),
    );
    expect(problems).toEqual([]);
  });

  it("every projection id is unique with a known mode", () => {
    const ids = PROJECTIONS.map((projection) => projection.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const projection of PROJECTIONS) {
      expect(["simple", "power"]).toContain(projection.mode);
    }
  });

  it("every public event type is rendered by at least one projection", () => {
    const rendered = new Set<AuditEventType>(PROJECTIONS.flatMap((projection) => projection.events));
    const publicEvents = (Object.entries(EVENT_REGISTRY) as [AuditEventType, { surface: string }][])
      .filter(([, registration]) => registration.surface === "public")
      .map(([type]) => type);
    const missing = publicEvents.filter((type) => !rendered.has(type));
    expect(missing).toEqual([]);
  });

  it("internal-only events are whitelisted explicitly and reported", () => {
    const rendered = new Set<AuditEventType>(PROJECTIONS.flatMap((projection) => projection.events));
    const internalEvents = (Object.entries(EVENT_REGISTRY) as [AuditEventType, { surface: string }][])
      .filter(([, registration]) => registration.surface === "internal")
      .map(([type]) => type);
    // An internal event that nonetheless renders is fine (belt and braces); an
    // internal event that is neither rendered nor whitelisted is a silent gap.
    const unaccounted = internalEvents.filter((type) => !rendered.has(type) && !INTERNAL_ONLY_EVENTS.includes(type));
    expect(unaccounted).toEqual([]);
    // The whitelist itself must stay meaningful: no whitelisted event may be public.
    const whitelistedButPublic = INTERNAL_ONLY_EVENTS.filter((type) => EVENT_REGISTRY[type]?.surface === "public");
    expect(whitelistedButPublic).toEqual([]);
    console.log(
      `check:surface — ${String(PROJECTIONS.length)} projections cover ${String(new Set(PROJECTIONS.flatMap((p) => p.events)).size)} distinct event types; internal-only whitelist: ${INTERNAL_ONLY_EVENTS.length === 0 ? "(none)" : INTERNAL_ONLY_EVENTS.join(", ")}`,
    );
  });
});
