"use client";
// Simple-mode spend card: "what did the work cost?" — real USD rollups from
// model.call events (M3). While no model call exists yet, the card shows its
// empty state instead of inventing a number.
import type { SpendCardModel } from "../projections.ts";
import { Badge, Card, CardContent, CardHeader, CardTitle, EmptyState } from "./ui.tsx";

export interface SpendCardProps {
  model: SpendCardModel;
}

const USD_DISPLAY_DECIMALS = 4;

export function SpendCard({ model }: SpendCardProps): React.ReactElement {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Spend</CardTitle>
        {model.byModel.length === 0 ? <Badge tone="neutral">no spend yet</Badge> : <Badge tone="neutral">${model.totalUsd.toFixed(USD_DISPLAY_DECIMALS)} total</Badge>}
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {model.byModel.length === 0 ? <EmptyState>Spend appears as soon as tasks use a model.</EmptyState> : null}
        {model.byModel.map((entry) => (
          <div key={entry.model} className="flex items-center justify-between rounded-lg bg-zinc-50 px-3 py-2 text-sm dark:bg-zinc-900">
            <span>{entry.model}</span>
            <span className="text-zinc-500 dark:text-zinc-400">
              {String(entry.calls)} calls · ${entry.usd.toFixed(USD_DISPLAY_DECIMALS)}
            </span>
          </div>
        ))}
        {model.byDay.length > 1 ? (
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            across {String(model.byDay.length)} days, ${Math.max(...model.byDay.map((day) => day.usd)).toFixed(USD_DISPLAY_DECIMALS)} peak day
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}