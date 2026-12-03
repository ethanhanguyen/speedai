"use client";
// Power-mode trace viewer: every audit event of one run, rendered from the typed
// payloads — the log is the only source, nothing is re-derived or summarized
// server-side beyond the shared describeEvent vocabulary.
import { useState } from "react";
import type { TraceModel } from "../projections.ts";
import { Badge, Card, CardContent, CardHeader, CardTitle } from "./ui.tsx";

export interface TraceViewerProps {
  model: TraceModel;
}

export function TraceViewer({ model }: TraceViewerProps): React.ReactElement {
  const [openSeq, setOpenSeq] = useState<number | null>(null);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Trace — {model.taskId}</CardTitle>
        <Badge tone="neutral">{String(model.entries.length)} events</Badge>
      </CardHeader>
      <CardContent className="flex flex-col gap-1">
        {model.entries.map((entry) => (
          <div key={String(entry.seq)} className="rounded-lg">
            <button
              type="button"
              onClick={() => setOpenSeq((current) => (current === entry.seq ? null : entry.seq))}
              className="flex w-full items-center gap-3 px-2 py-1.5 text-left text-sm hover:bg-zinc-50 dark:hover:bg-zinc-800/60"
            >
              <span className="w-16 shrink-0 text-xs text-zinc-400">{new Date(entry.occurredAt).toLocaleTimeString()}</span>
              <Badge tone="neutral">{entry.type}</Badge>
              <span className="min-w-0 flex-1 truncate text-zinc-900 dark:text-zinc-100">{entry.summary}</span>
            </button>
            {openSeq === entry.seq ? (
              <pre className="mx-2 mb-1 overflow-x-auto rounded-lg bg-zinc-950 p-3 text-xs leading-relaxed text-zinc-100">{JSON.stringify(entry.payload, null, 2)}</pre>
            ) : null}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}