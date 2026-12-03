// The projection manifest — the machine-checkable surface contract (invariant 4).
// Every console projection declares which audit event types it renders; the
// check:surface gate cross-references this manifest against the event registry in
// packages/audit: a public event type no projection renders fails the build, and
// internal-only events are whitelisted explicitly here.
//
// The manifest is ALSO the composition root: the console app renders its cards by
// looking them up here (typed per projection at the use site), so a projection
// removed from the manifest disappears from the UI and the surface check fails on
// the same commit. One source of truth, no drift.
import { EVENT_REGISTRY, type AuditEventType } from "@speedai/audit/registry";
import type { ComponentType } from "react";
import { AuditExplorer } from "./components/audit-explorer.tsx";
import { ApprovalsCard } from "./components/approvals-card.tsx";
import { CaseView } from "./components/case-view.tsx";
import { DigestView } from "./components/digest-view.tsx";
import { QualityCard } from "./components/quality-card.tsx";
import { QueueCard } from "./components/queue-card.tsx";
import { ReplayPlayer } from "./components/replay-player.tsx";
import { RunList } from "./components/run-list.tsx";
import { SpendCard } from "./components/spend-card.tsx";
import { TraceViewer } from "./components/trace-viewer.tsx";

export type ConsoleMode = "simple" | "power";

export interface ProjectionEntry {
  /** Stable projection id — mirrors the registry's consumer references. */
  id: string;
  mode: ConsoleMode;
  /** The audit event types this projection renders. */
  events: readonly AuditEventType[];
  /** Typed at the use site (each projection has its own model prop). */
  component: ComponentType<unknown>;
}

function projection<Props>(id: string, mode: ConsoleMode, events: readonly AuditEventType[], component: ComponentType<Props>): ProjectionEntry {
  return { id, mode, events, component: component as unknown as ComponentType<unknown> };
}

/**
 * The audit explorer renders the raw log, so it is the catch-all consumer of
 * every event type — the projection that keeps the surface contract complete
 * even for event types whose dedicated card lands in a later milestone.
 */
const EVERY_AUDIT_EVENT_TYPE = Object.keys(EVENT_REGISTRY) as readonly AuditEventType[];

/** The registry, one entry per console projection, grouped by mode. */
export const PROJECTIONS: readonly ProjectionEntry[] = [
  projection("queue-card", "simple", ["task.intake", "task.state", "escalation.raised"], QueueCard),
  projection("approvals-card", "simple", ["approval.request", "approval.decision"], ApprovalsCard),
  projection("quality-card", "simple", ["eval.verdict", "alert.raised"], QualityCard),
  projection("spend-card", "simple", ["model.call"], SpendCard),
  projection("digest-view", "simple", ["digest.emitted", "action.executed"], DigestView),
  projection("run-list", "power", ["task.intake", "task.state"], RunList),
  projection("case-view", "power", ["task.intake", "task.state"], CaseView),
  projection("run-trace", "power", ["task.intake", "task.state", "step.checkpoint", "model.call", "tool.call", "artifact.stored", "artifact.extracted", "action.executed", "config.changed", "escalation.raised"], TraceViewer),
  projection("replay-player", "power", ["task.intake", "task.state", "step.checkpoint", "model.call", "tool.call", "artifact.stored", "artifact.extracted", "approval.request", "approval.decision", "action.executed", "eval.verdict", "alert.raised", "escalation.raised"], ReplayPlayer),
  projection("audit-explorer", "power", EVERY_AUDIT_EVENT_TYPE, AuditExplorer),
];

export type { AuditExplorerProps } from "./components/audit-explorer.tsx";
export type { ApprovalsCardProps } from "./components/approvals-card.tsx";
export type { DigestViewProps } from "./components/digest-view.tsx";
export type { QualityCardProps } from "./components/quality-card.tsx";
export type { QueueCardProps } from "./components/queue-card.tsx";
export type { ReplayPlayerProps } from "./components/replay-player.tsx";
export type { RunListProps } from "./components/run-list.tsx";
export type { CaseViewProps } from "./components/case-view.tsx";
export type { SpendCardProps } from "./components/spend-card.tsx";
export type { TraceViewerProps } from "./components/trace-viewer.tsx";
/** Event types whitelisted as internal-only (must never be required to surface). */
export const INTERNAL_ONLY_EVENTS: readonly AuditEventType[] = [];
