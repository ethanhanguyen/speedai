// The single mapping from typed settings to audit operation knobs (invariant 3):
// callers never hand-roll batch/page/chunk sizes — they pass settings through here.
import type { Settings } from "@speedai/config";
import type { AppendOptions } from "./writer.ts";
import type { ReplayQuery } from "./reader.ts";
import type { ExportQuery } from "./export.ts";

export interface AuditKnobs {
  append: AppendOptions;
  replay: Omit<ReplayQuery, "workspaceId" | "taskId">;
  export: Omit<ExportQuery, "workspaceId" | "from" | "to">;
}

export function auditKnobs(settings: Settings): AuditKnobs {
  return {
    append: { batchSize: settings.audit.insertBatchSize },
    replay: { pageSize: settings.audit.replayPageSize },
    export: { chunkSize: settings.audit.exportChunkSize },
  };
}
