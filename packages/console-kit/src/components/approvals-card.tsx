"use client";
// Simple-mode approvals card: inline approve/reject with full attribution. The
// decision goes through the approval gateway's submitDecision entry point — the
// console never writes decision records itself.
import { useState } from "react";
import type { ApprovalDecisionName, ApprovalView, ApprovalsCardModel } from "../projections.ts";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, EmptyState } from "./ui.tsx";

export interface ApprovalsCardProps {
  model: ApprovalsCardModel;
  /** Submits the decision through the app's typed RPC → approval gateway. */
  onDecide: (approvalId: string, decision: Exclude<ApprovalDecisionName, "modify">) => Promise<void>;
}

export function ApprovalsCard({ model, onDecide }: ApprovalsCardProps): React.ReactElement {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const decide = async (approvalId: string, decision: Exclude<ApprovalDecisionName, "modify">): Promise<void> => {
    setBusyId(approvalId);
    setError(null);
    try {
      await onDecide(approvalId, decision);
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
            <PendingRow key={approval.approvalId} approval={approval} busy={busyId === approval.approvalId} onDecide={decide} />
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

function PendingRow({ approval, busy, onDecide }: { approval: ApprovalView; busy: boolean; onDecide: ApprovalsCardProps["onDecide"] }): React.ReactElement {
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