"use client";

// One button: send the client their reviewed document, acknowledging exactly
// the findings the review console listed (the server recomputes and rejects a
// mismatch). The result is stated — delivered or not (no SMTP configured),
// never silently. The done state is terminal: the client gets one email.
import { useState } from "react";

export function DeliverButton({ token, clientEmail, findingIds }: { token: string; clientEmail: string; findingIds: readonly string[] }): React.ReactElement {
  const [state, setState] = useState<"idle" | "busy" | "done" | "failed">("idle");
  const [message, setMessage] = useState<string | null>(null);

  if (state === "done") {
    return <p className="rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">{message ?? "Delivered."}</p>;
  }

  return (
    <div>
      <button
        type="button"
        disabled={state === "busy"}
        onClick={async () => {
          setState("busy");
          try {
            const res = await fetch("/api/scan/deliver", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ token, acknowledgedFindingIds: findingIds }),
            });
            const data = (await res.json()) as { ok?: boolean; delivered?: boolean; error?: string };
            if (!res.ok || data.ok !== true) {
              throw new Error(data.error ?? "delivery failed");
            }
            setMessage(data.delivered === true ? `Delivered to ${clientEmail}. One email — that was the whole sequence.` : `No SMTP configured — nothing was sent to ${clientEmail} (stated posture). The report link is in the token below the review email.`);
            setState("done");
          } catch (err) {
            setMessage(err instanceof Error ? err.message : String(err));
            setState("failed");
          }
        }}
        className="rounded-lg bg-amber-700 px-6 py-3 text-sm font-medium text-white hover:bg-amber-800 disabled:opacity-50"
      >
        {state === "busy" ? "Sending…" : findingIds.length > 0 ? `I've checked all ${String(findingIds.length)} findings — deliver to ${clientEmail}` : `Nothing to check — deliver to ${clientEmail}`}
      </button>
      {state === "failed" && message !== null && <p className="mt-2 text-sm text-red-700">{message}</p>}
    </div>
  );
}