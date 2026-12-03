import { loadSettings } from "@speedai/config";
import { CaseViewCardView } from "../../../components/power-views";

/** Power-mode case view (M4): runs grouped by the case they attach to. */
export default function CasesPage(): React.ReactElement {
  const { settings } = loadSettings();
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-4 px-4 py-6">
      <nav className="flex items-center gap-4">
        <a href="/" className="text-sm text-zinc-500 hover:text-[var(--accent)] dark:text-zinc-400">
          Overview
        </a>
        <a href="/power" className="text-sm text-zinc-500 hover:text-[var(--accent)] dark:text-zinc-400">
          Runs
        </a>
        <span className="text-sm font-medium text-zinc-900 dark:text-zinc-100">Cases</span>
        <a href="/power/audit" className="text-sm text-zinc-500 hover:text-[var(--accent)] dark:text-zinc-400">
          Audit log
        </a>
      </nav>
      <CaseViewCardView refreshIntervalMs={settings.console.refreshIntervalMs} />
    </main>
  );
}
