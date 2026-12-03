"use client";
// Power mode: run list, run detail (trace + replay), audit explorer. Same data
// layer as simple mode — typed RPC against the audit log, zero parallel state.
// Page sizes and refresh intervals arrive from typed settings via the pages.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ComponentType } from "react";
import { EVENT_REGISTRY, type AuditEventType } from "@speedai/audit/registry";
import {
  PROJECTIONS,
  type AuditExplorerProps,
  type AuditPageResponse,
  type CaseViewProps,
  type CaseViewResponse,
  type ReplayPlayerProps,
  type RunDetailResponse,
  type RunListProps,
  type RunListResponse,
  type TraceViewerProps,
} from "@speedai/console-kit";
import { fetchJson } from "../lib/client";

const runListEntry = PROJECTIONS.find((projection) => projection.id === "run-list");
const caseEntry = PROJECTIONS.find((projection) => projection.id === "case-view");
const traceEntry = PROJECTIONS.find((projection) => projection.id === "run-trace");
const replayEntry = PROJECTIONS.find((projection) => projection.id === "replay-player");
const explorerEntry = PROJECTIONS.find((projection) => projection.id === "audit-explorer");
if (runListEntry === undefined || caseEntry === undefined || traceEntry === undefined || replayEntry === undefined || explorerEntry === undefined) {
  throw new Error("power-mode projections missing from the manifest — the surface check should have failed first");
}
const RunList = runListEntry.component as ComponentType<RunListProps>;
const CaseViewCard = caseEntry.component as ComponentType<CaseViewProps>;
const TraceViewer = traceEntry.component as ComponentType<TraceViewerProps>;
const ReplayPlayer = replayEntry.component as ComponentType<ReplayPlayerProps>;
const AuditExplorer = explorerEntry.component as ComponentType<AuditExplorerProps>;

const ALL_EVENT_TYPES = Object.keys(EVENT_REGISTRY) as readonly AuditEventType[];

export function RunListView({ refreshIntervalMs }: { refreshIntervalMs: number }): React.ReactElement {
  const query = useQuery({
    queryKey: ["runs"],
    queryFn: () => fetchJson<RunListResponse>("/api/runs"),
    refetchInterval: refreshIntervalMs,
  });
  if (query.isError) {
    return <ErrorNote message={query.error.message} />;
  }
  if (query.data === undefined) {
    return <Pending />;
  }
  return <RunList model={query.data} runHref={(taskId) => `/power/run/${taskId}`} />;
}

/** M4: the case view — runs grouped by the case they attach to, from the log. */
export function CaseViewCardView({ refreshIntervalMs }: { refreshIntervalMs: number }): React.ReactElement {
  const query = useQuery({
    queryKey: ["cases"],
    queryFn: () => fetchJson<CaseViewResponse>("/api/cases"),
    refetchInterval: refreshIntervalMs,
  });
  if (query.isError) {
    return <ErrorNote message={query.error.message} />;
  }
  if (query.data === undefined) {
    return <Pending />;
  }
  return <CaseViewCard model={query.data} runHref={(taskId) => `/power/run/${taskId}`} />;
}

export function RunDetailView({ taskId }: { taskId: string }): React.ReactElement {
  const query = useQuery({
    queryKey: ["run", taskId],
    queryFn: () => fetchJson<RunDetailResponse>(`/api/run/${taskId}`),
  });
  if (query.isError) {
    return <ErrorNote message={query.error.message} />;
  }
  if (query.data === undefined) {
    return <Pending />;
  }
  return (
    <div className="flex flex-col gap-4">
      <TraceViewer model={query.data.trace} />
      <ReplayPlayer model={query.data.replay} />
    </div>
  );
}

export function AuditExplorerView(): React.ReactElement {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["audit"],
    queryFn: () => fetchJson<AuditPageResponse>("/api/audit"),
  });
  const loadMore = async (): Promise<void> => {
    const current = queryClient.getQueryData<AuditPageResponse>(["audit"]);
    if (current === undefined || current.nextSeq === null) {
      return;
    }
    const next = await fetchJson<AuditPageResponse>(`/api/audit?afterSeq=${String(current.nextSeq)}`);
    queryClient.setQueryData<AuditPageResponse>(["audit"], { entries: [...current.entries, ...next.entries], nextSeq: next.nextSeq });
  };
  if (query.isError) {
    return <ErrorNote message={query.error.message} />;
  }
  if (query.data === undefined) {
    return <Pending />;
  }
  return (
    <AuditExplorer
      entries={query.data.entries}
      allTypes={ALL_EVENT_TYPES}
      nextSeq={query.data.nextSeq}
      onLoadMore={() => void loadMore()}
      loading={query.isFetching}
      exportHref="/api/export"
    />
  );
}

function Pending(): React.ReactElement {
  return <p className="py-10 text-center text-sm text-zinc-500 dark:text-zinc-400">Loading…</p>;
}

function ErrorNote({ message }: { message: string }): React.ReactElement {
  return <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-900/40 dark:text-red-300">{message}</p>;
}