"use client";
// Simple-mode quality card: "how often is the work handled correctly?" — sampled
// accuracy from eval.verdict events plus any raised alerts. While the live
// sampler has not produced verdicts yet (producer lands in M3), the card shows
// its empty state instead of inventing a number.
import type { QualityCardModel } from "../projections.ts";
import { Badge, Card, CardContent, CardHeader, CardTitle, EmptyState } from "./ui.tsx";

export interface QualityCardProps {
  model: QualityCardModel;
}

export function QualityCard({ model }: QualityCardProps): React.ReactElement {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Quality</CardTitle>
        {model.accuracy === null ? <Badge tone="neutral">no samples yet</Badge> : <Badge tone={model.accuracy >= 0.9 ? "good" : model.accuracy >= 0.7 ? "warn" : "bad"}>{Math.round(model.accuracy * 100)}% handled correctly</Badge>}
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {model.alerts.length === 0 && model.verdicts === 0 ? <EmptyState>Quality checks start as soon as sampled runs exist.</EmptyState> : null}
        {model.alerts.map((alert, index) => (
          <div key={`${alert.kind}-${alert.occurredAt}-${String(index)}`} className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-900/30 dark:text-amber-200">
            {alert.message}
          </div>
        ))}
        {model.verdicts > 0 ? (
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            {String(model.passed)} of {String(model.verdicts)} sampled tasks passed review.
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}