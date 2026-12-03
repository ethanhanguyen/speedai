"use client";
// Simple-mode digest view: what was handled recently, in the owner's language.
// Renders digest.emitted events plus the consequential actions inside each
// digest window — straight from the log, no parallel state.
import type { DigestViewModel } from "../projections.ts";
import { Card, CardContent, CardHeader, CardTitle, EmptyState } from "./ui.tsx";

export interface DigestViewProps {
  model: DigestViewModel;
}

export function DigestView({ model }: DigestViewProps): React.ReactElement {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Recent summaries</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {model.digests.length === 0 ? <EmptyState>No daily summaries yet.</EmptyState> : null}
        {model.digests.map((digest) => (
          <div key={digest.taskId} className="rounded-lg border border-zinc-200 px-3 py-2 dark:border-zinc-800">
            <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
              {digest.periodStart.slice(0, 10)} → {digest.periodEnd.slice(0, 10)}
            </p>
            <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
              {String(digest.tasksProcessed)} tasks · {String(digest.completed)} done · {String(digest.escalated)} need attention
            </p>
            {digest.actions.length > 0 ? (
              <ul className="mt-1.5 list-inside list-disc text-xs text-zinc-600 dark:text-zinc-300">
                {digest.actions.map((action, index) => (
                  <li key={`${action.action}-${String(index)}`}>
                    {action.action} → {action.target}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}