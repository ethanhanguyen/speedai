import { AuditExplorerView } from "../../../components/power-views";

/** Power mode: the raw audit log — filterable, paged, exportable. */
export default function AuditPage(): React.ReactElement {
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-4 px-4 py-6">
      <nav className="flex items-center gap-4">
        <a href="/power" className="text-sm text-zinc-500 hover:text-[var(--accent)] dark:text-zinc-400">
          Runs
        </a>
        <span className="text-sm font-medium text-zinc-900 dark:text-zinc-100">Audit log</span>
      </nav>
      <AuditExplorerView />
    </main>
  );
}
