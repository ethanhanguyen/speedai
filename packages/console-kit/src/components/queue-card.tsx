"use client";
// Simple-mode queue card: the owner's answer to "what is being handled right now?"
// Renders the projection built by buildQueueCard — business language only.
import type { QueueCardModel, QueueTask } from "../projections.ts";
import { statusLabel } from "../projections.ts";
import { Badge, Card, CardContent, CardHeader, CardTitle, EmptyState } from "./ui.tsx";

export interface QueueCardProps {
  model: QueueCardModel;
}

const STATUS_TONES: Record<QueueTask["status"], "neutral" | "accent" | "good" | "bad"> = {
  queued: "neutral",
  running: "accent",
  completed: "good",
  escalated: "bad",
};

export function QueueCard({ model }: QueueCardProps): React.ReactElement {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Work queue</CardTitle>
        <Badge tone="neutral">{String(model.tasks.length)} tasks</Badge>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {model.tasks.length === 0 ? (
          <EmptyState>No tasks yet — new work shows up here automatically.</EmptyState>
        ) : (
          model.tasks.map((task) => (
            <div key={task.taskId} className="flex items-center justify-between gap-3 rounded-lg px-2 py-1.5 hover:bg-zinc-50 dark:hover:bg-zinc-800/60">
              <div className="min-w-0">
                <p className="truncate text-sm text-zinc-900 dark:text-zinc-100">{task.title}</p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">{new Date(task.updatedAt).toLocaleString()}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {task.escalations > 0 ? <Badge tone="warn">{String(task.escalations)} escalation{task.escalations === 1 ? "" : "s"}</Badge> : null}
                <Badge tone={STATUS_TONES[task.status]}>{statusLabel(task.status)}</Badge>
              </div>
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}