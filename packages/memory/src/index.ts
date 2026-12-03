// @speedai/memory (M4): engagement-scoped typed records + the case entity,
// workspace-isolated at the schema level (RLS). The console case view is a
// projection of the audit log — this package owns the WRITE side and the
// recall API workflows consume.
export {
  createMemoryStore,
  migrateMemory,
  MEMORY_MIGRATION_FILES,
  RecordSchemas,
  threadKeyForSender,
  type MemoryCase,
  type MemoryRecord,
  type MemoryStore,
  type MemoryWrite,
  type RecordKind,
  type RecordPayload,
} from "./memory.ts";
