"use client";
// Simple-mode approvals card: inline approve/reject for action approvals, and
// answerable questions for info requests (askHuman, M3.5). Decisions go through
// the approval gateway's submitDecision entry point — the console never writes
// decision records itself. Business language only: an info request renders as
// "a question needs your answer", never as "info kind".
import { useState } from "react";
import type { ApprovalDecisionName, ApprovalView, ApprovalsCardModel } from "../projections.ts";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, EmptyState } from "./ui.tsx";

export interface ApprovalsCardProps {
  model: ApprovalsCardModel;
  /** Submits approve/reject through the app's typed RPC → approval gateway. */
  onDecide: (approvalId: string, decision: Exclude<ApprovalDecisionName, "modify" | "answer">) => Promise<void>;
  /** Submits the owner's typed answer to an info request (M3.5 askHuman). */
  onAnswer: (approvalId: string, answer: string) => Promise<void>;
}

export function ApprovalsCard({ model, onDecide, onAnswer }: ApprovalsCardProps): React.ReactElement {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (approvalId: string, action: () => Promise<void>): Promise<void> => {
    setBusyId(approvalId);
    setError(null);
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Approvals</CardTitle>
        <Badge tone={model.pending.length > 0 ? "warn" : "neutral"}>{String(model.pending.length)} waiting</Badge>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {error !== null ? <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-900/40 dark:text-red-300">{error}</p> : null}
        {model.pending.length === 0 ? (
          <EmptyState>Nothing waiting on you.</EmptyState>
        ) : (
          model.pending.map((approval) => (
            <PendingRow
              key={approval.approvalId}
              approval={approval}
              busy={busyId === approval.approvalId}
              onDecide={(id, decision) => run(id, () => onDecide(id, decision))}
              onAnswer={(id, answer) => run(id, () => onAnswer(id, answer))}
            />
          ))
        )}
        {model.decided.slice(-5).reverse().map((approval) => (
          <div key={approval.approvalId} className="flex items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-sm text-zinc-600 dark:text-zinc-400">
            <span className="min-w-0 truncate">{approval.summary}</span>
            <span className="shrink-0">
              {approval.decision === null ? "" : `${approval.decision.decision} by ${approval.decision.actor} · ${approval.decision.channel}`}
            </span>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function PendingRow({
  approval,
  busy,
  onDecide,
  onAnswer,
}: {
  approval: ApprovalView;
  busy: boolean;
  onDecide: ApprovalsCardProps["onDecide"];
  onAnswer: ApprovalsCardProps["onAnswer"];
}): React.ReactElement {
  const [answer, setAnswer] = useState("");

  if (approval.kind === "info") {
    return (
      <div className="rounded-lg border border-zinc-200 px-3 py-2 dark:border-zinc-800">
        <p className="text-sm text-zinc-900 dark:text-zinc-100">{approval.question ?? approval.summary}</p>
        <p className="text-xs text-zinc-500 dark:text-zinc-400">A run is waiting for your answer · asked {new Date(approval.requestedAt).toLocaleString()}</p>
        <div className="mt-2 flex gap-2">
          <input
            className="min-w-0 flex-1 rounded-md border border-zinc-300 px-2 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
            placeholder="Type your answer…"
            value={answer}
            disabled={busy}
            onChange={(event) => setAnswer(event.target.value)}
          />
          <Button
            variant="primary"
            disabled={busy || answer.trim().length === 0}
            onClick={() => void onAnswer(approval.approvalId, answer)}
          >
            Send answer
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-zinc-200 px-3 py-2 dark:border-zinc-800">
      <div className="min-w-0">
        <p className="truncate text-sm text-zinc-900 dark:text-zinc-100">{approval.summary}</p>
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          {approval.tool} · requested {new Date(approval.requestedAt).toLocaleString()}
        </p>
      </div>
      <div className="flex shrink-0 gap-2">
        <Button variant="primary" disabled={busy} onClick={() => void onDecide(approval.approvalId, "approve")}>
          Approve
        </Button>
        <Button variant="outline" disabled={busy} onClick={() => void onDecide(approval.approvalId, "reject")}>
          Reject
        </Button>
      </div>
    </div>
  );
}