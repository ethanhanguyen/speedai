"use client";
// Power-mode replay player: steps through a historical run event by event,
// exactly as the log recorded it — the replay reads the same stream the run
// wrote, so what the owner sees is what happened.
import { useState } from "react";
import type { ReplayModel } from "../projections.ts";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle } from "./ui.tsx";

export interface ReplayPlayerProps {
  model: ReplayModel;
}

export function ReplayPlayer({ model }: ReplayPlayerProps): React.ReactElement {
  const [position, setPosition] = useState(0);
  const atEnd = position >= model.steps.length;
  const visible = model.steps.slice(0, position);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Replay — {model.title ?? model.taskId}</CardTitle>
        <Badge tone="neutral">
          {String(Math.min(position, model.steps.length))}/{String(model.steps.length)}
        </Badge>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex gap-2">
          <Button variant="outline" disabled={position === 0} onClick={() => setPosition(0)}>
            ⏮ Start
          </Button>
          <Button variant="primary" disabled={atEnd} onClick={() => setPosition((current) => current + 1)}>
            ▶ Next event
          </Button>
          <Button variant="ghost" disabled={atEnd} onClick={() => setPosition(model.steps.length)}>
            ⏭ End
          </Button>
        </div>
        {visible.length === 0 ? <p className="py-4 text-center text-sm text-zinc-500 dark:text-zinc-400">Press “Next event” to step through the run.</p> : null}
        <ol className="flex flex-col gap-1">
          {visible.map((step) => (
            <li key={String(step.entry.seq)} className="flex items-center gap-3 rounded-lg px-2 py-1 text-sm">
              <span className="w-16 shrink-0 text-xs text-zinc-400">{new Date(step.entry.occurredAt).toLocaleTimeString()}</span>
              <Badge tone="neutral">{step.entry.type}</Badge>
              <span className="min-w-0 flex-1 truncate text-zinc-900 dark:text-zinc-100">{step.entry.summary}</span>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}