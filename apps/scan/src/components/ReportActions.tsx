"use client";

// The two interactive affordances on the report: the browser's print dialog
// (which IS the PDF path — no PDF library) and the single pilot CTA.
import { captureClientEvent } from "../app/providers";

export function PrintButton(): React.ReactElement {
  return (
    <button
      type="button"
      onClick={() => {
        window.print();
      }}
      className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium hover:border-stone-500"
    >
      Print / Save as PDF
    </button>
  );
}

export function PilotCta(): React.ReactElement {
  return (
    <a
      href="https://speedaitech.com/#contact"
      onClick={() => {
        captureClientEvent("pilot_cta");
      }}
      className="rounded-lg bg-amber-700 px-4 py-2 text-sm font-medium text-white hover:bg-amber-800"
    >
      Talk about a pilot
    </a>
  );
}