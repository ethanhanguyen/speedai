// Delivery adapter tests (M3): drift/budget alerts ride the ONE owner-facing
// delivery path — same channels as approvals, escalations, digests.
import { describe, expect, it } from "vitest";
import { loadSettings } from "@speedai/config";
import { alertNotifierFromDelivery, createDelivery, type DeliveryChannel, type DeliveryMessage } from "./delivery.ts";

function testSettings() {
  return loadSettings({ env: { SPEEDAI_DATABASE_URL: "postgres://test", SPEEDAI_DBOS_SYSTEM_URL: "postgres://test" } }).settings;
}

function fakeChannel(name: "console", sent: DeliveryMessage[]): DeliveryChannel {
  return { name, send: async (message) => void sent.push(message) };
}

describe("alertNotifierFromDelivery (M3)", () => {
  it("routes drift/budget alerts through the one delivery path", async () => {
    const sent: DeliveryMessage[] = [];
    const delivery = createDelivery({ settings: testSettings(), channels: [fakeChannel("console", sent)] });
    const notifier = alertNotifierFromDelivery(delivery);
    const result = await notifier.notify({ kind: "drift.accuracy", severity: "warning", message: "accuracy dropped", scope: "wf" });
    expect(result.channels).toEqual(["console"]);
    expect(sent[0]).toMatchObject({ kind: "alert", workspaceId: "wf", alertKind: "drift.accuracy", severity: "warning" });
  });

  it("an alert without a scope attributes to the system workspace, never silently dropped", async () => {
    const sent: DeliveryMessage[] = [];
    const delivery = createDelivery({ settings: testSettings(), channels: [fakeChannel("console", sent)] });
    await alertNotifierFromDelivery(delivery).notify({ kind: "budget.hard", severity: "critical", message: "cap hit" });
    expect(sent[0]).toMatchObject({ kind: "alert", workspaceId: "system" });
  });
});
