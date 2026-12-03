"use client";
// Simple mode: the owner's home page. One typed RPC call feeds all four cards
// (one projection pass over the log), polled at the configured refresh interval.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ComponentType } from "react";
import { PROJECTIONS, type ApprovalsCardProps, type DecisionBody, type DecisionResponse, type DigestViewProps, type QualityCardProps, type QueueCardProps, type SimpleResponse, type SpendCardProps } from "@speedai/console-kit";
import { fetchJson, postJson } from "../lib/client";

const queueEntry = PROJECTIONS.find((projection) => projection.id === "queue-card");
const approvalsEntry = PROJECTIONS.find((projection) => projection.id === "approvals-card");
const qualityEntry = PROJECTIONS.find((projection) => projection.id === "quality-card");
const spendEntry = PROJECTIONS.find((projection) => projection.id === "spend-card");
const digestEntry = PROJECTIONS.find((projection) => projection.id === "digest-view");
if (queueEntry === undefined || approvalsEntry === undefined || qualityEntry === undefined || spendEntry === undefined || digestEntry === undefined) {
  throw new Error("simple-mode projections missing from the manifest — the surface check should have failed first");
}
const QueueCard = queueEntry.component as ComponentType<QueueCardProps>;
const ApprovalsCard = approvalsEntry.component as ComponentType<ApprovalsCardProps>;
const QualityCard = qualityEntry.component as ComponentType<QualityCardProps>;
const SpendCard = spendEntry.component as ComponentType<SpendCardProps>;
const DigestView = digestEntry.component as ComponentType<DigestViewProps>;

export function SimpleView({ refreshIntervalMs, actor }: { refreshIntervalMs: number; actor: string }): React.ReactElement {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["simple"],
    queryFn: () => fetchJson<SimpleResponse>("/api/simple"),
    refetchInterval: refreshIntervalMs,
  });

  const decision = useMutation({
    mutationFn: (input: { approvalId: string; decision: "approve" | "reject" | "answer"; answer?: string }) => {
      const body: DecisionBody = {
        approvalId: input.approvalId,
        decision: input.decision,
        actor,
        // exactOptionalPropertyTypes: the answer travels only on answer decisions.
        ...(input.answer !== undefined ? { answer: input.answer } : {}),
      };
      return postJson<DecisionResponse>("/api/decision", body);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["simple"] });
    },
  });

  if (query.isError) {
    return <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-900/40 dark:text-red-300">{String(query.error.message)}</p>;
  }
  if (query.data === undefined) {
    return <p className="py-10 text-center text-sm text-zinc-500 dark:text-zinc-400">Loading…</p>;
  }
  const model = query.data;
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <QueueCard model={model.queue} />
      <ApprovalsCard
        model={model.approvals}
        onDecide={async (approvalId, decisionName) => {
          const result = await decision.mutateAsync({ approvalId, decision: decisionName });
          if (!result.applied) {
            throw new Error(result.reason ?? "decision was not applied");
          }
        }}
        onAnswer={async (approvalId, answer) => {
          const result = await decision.mutateAsync({ approvalId, decision: "answer", answer });
          if (!result.applied) {
            throw new Error(result.reason ?? "answer was not applied");
          }
        }}
      />
      <QualityCard model={model.quality} />
      <SpendCard model={model.spend} />
      <DigestView model={model.digest} />
    </div>
  );
}