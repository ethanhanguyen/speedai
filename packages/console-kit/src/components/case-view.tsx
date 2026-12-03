"use client";
// Power-mode case view: runs grouped by the case they attach to (M4). A case is
// a long-lived engagement; membership is projected from task.intake payloads —
// the same log everything else reads (invariant 2). Plain anchors keep this
// package framework-light.
import type { CaseRun, CaseViewModel } from "../projections.ts";
import { statusLabel } from "../projections.ts";
import { Badge, Card, CardContent, CardHeader, CardTitle, EmptyState } from "./ui.tsx";

const STATUS_TONES: Record<CaseRun["status"], "neutral" | "accent" | "good" | "bad"> = {
  queued: "neutral",
  running: "accent",
  completed: "good",
  escalated: "bad",
};

export interface CaseViewProps {
  model: CaseViewModel;
  /** Link target for each run's detail view — the app owns its routes. */
  runHref: (taskId: string) => string;
}

export function CaseView({ model, runHref }: CaseViewProps): React.ReactElement {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Cases</CardTitle>
        <Badge tone="neutral">{String(model.cases.length)} cases</Badge>
      </CardHeader>
      <CardContent className="flex flex-col gap-1">
        {model.cases.length === 0 ? (
          <EmptyState>No cases yet. Runs attached to a case (a long-lived engagement) are listed here.</EmptyState>
        ) : (
          model.cases.map((entry) => (
            <div key={entry.caseId} className="rounded-md border border-zinc-200 p-2 dark:border-zinc-800">
              <div className="mb-1 flex items-center justify-between">
                <span className="text-sm font-medium text-zinc-900 dark:text-zinc-100">{entry.caseId}</span>
                <Badge tone="neutral">{String(entry.runs.length)} runs</Badge>
              </div>
              {entry.runs.map((run) => (
                <div key={run.taskId} className="flex items-center justify-between py-0.5 text-sm">
                  <a href={runHref(run.taskId)} className="text-zinc-700 hover:text-[var(--accent)] dark:text-zinc-300">
                    {run.title}
                  </a>
                  <span className="flex items-center gap-2">
                    <Badge tone={STATUS_TONES[run.status]}>{statusLabel(run.status)}</Badge>
                    <span className="text-xs text-zinc-500">{run.updatedAt}</span>
                  </span>
                </div>
              ))}
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}