"use client";
// Power-mode audit explorer: the raw event log — filterable by type, paged by
// keyset, with JSONL export. This is the catch-all projection that keeps the
// surface contract complete: every audit event type renders here.
import { useState } from "react";
import type { AuditEventType } from "@speedai/audit";
import type { TraceEntry } from "../projections.ts";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle } from "./ui.tsx";

export interface AuditExplorerProps {
  entries: TraceEntry[];
  /** All event types offered as filters (the registry's keys). */
  allTypes: readonly AuditEventType[];
  /** Keyset cursor for the next page; null when the log is exhausted. */
  nextSeq: number | null;
  onLoadMore: () => void;
  loading: boolean;
  /** Window location for the JSONL export download (relative API route). */
  exportHref: string;
}

export function AuditExplorer({ entries, allTypes, nextSeq, onLoadMore, loading, exportHref }: AuditExplorerProps): React.ReactElement {
  const [typeFilter, setTypeFilter] = useState<AuditEventType | "all">("all");
  const shown = typeFilter === "all" ? entries : entries.filter((entry) => entry.type === typeFilter);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Audit log</CardTitle>
        <div className="flex items-center gap-2">
          <select
            value={typeFilter}
            onChange={(event) => setTypeFilter(event.target.value as AuditEventType | "all")}
            className="rounded-lg border border-zinc-300 bg-white px-2 py-1 text-xs dark:border-zinc-700 dark:bg-zinc-900"
          >
            <option value="all">All event types</option>
            {allTypes.map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </select>
          <a href={exportHref} className="text-xs font-medium text-[var(--accent)] hover:underline" download>
            Export JSONL
          </a>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-1">
        {shown.map((entry) => (
          <div key={String(entry.seq)} className="flex items-center gap-3 rounded-lg px-2 py-1 text-sm">
            <span className="w-16 shrink-0 text-xs text-zinc-400">{new Date(entry.occurredAt).toLocaleTimeString()}</span>
            <Badge tone="neutral">{entry.type}</Badge>
            <span className="min-w-0 flex-1 truncate text-zinc-900 dark:text-zinc-100">{entry.summary}</span>
          </div>
        ))}
        {nextSeq !== null ? (
          <Button variant="outline" disabled={loading} onClick={onLoadMore}>
            {loading ? "Loading…" : "Load more"}
          </Button>
        ) : null}
      </CardContent>
    </Card>
  );
}