"use client";
// Power-mode run list: every task in the workspace with its trigger, state, and
// escalation count — the entry point into trace and replay views. Plain anchors
// keep this package framework-light (no Next.js dependency in the SDK).
import type { RunListModel, RunSummary } from "../projections.ts";
import { statusLabel } from "../projections.ts";
import { Badge, Card, CardContent, CardHeader, CardTitle, EmptyState } from "./ui.tsx";

const STATUS_TONES: Record<RunSummary["status"], "neutral" | "accent" | "good" | "bad"> = {
  queued: "neutral",
  running: "accent",
  completed: "good",
  escalated: "bad",
};

export interface RunListProps {
  model: RunListModel;
  /** Link target for each run's detail view — the app owns its routes. */
  runHref: (taskId: string) => string;
}

export function RunList({ model, runHref }: RunListProps): React.ReactElement {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Runs</CardTitle>
        <Badge tone="neutral">{String(model.runs.length)} runs</Badge>
      </CardHeader>
      <CardContent className="flex flex-col gap-1">
        {model.runs.length === 0 ? (
          <EmptyState>No runs recorded yet.</EmptyState>
        ) : (
          model.runs.map((run) => (
            <a
              key={run.taskId}
              href={runHref(run.taskId)}
              className="flex items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-sm hover:bg-zinc-50 dark:hover:bg-zinc-800/60"
            >
              <div className="min-w-0">
                <p className="truncate text-zinc-900 dark:text-zinc-100">{run.title}</p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  {run.trigger} · {new Date(run.updatedAt).toLocaleString()}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {run.escalations > 0 ? <Badge tone="warn">{String(run.escalations)} escalation{run.escalations === 1 ? "" : "s"}</Badge> : null}
                <Badge tone={STATUS_TONES[run.status]}>{statusLabel(run.status)}</Badge>
              </div>
            </a>
          ))
        )}
      </CardContent>
    </Card>
  );
}