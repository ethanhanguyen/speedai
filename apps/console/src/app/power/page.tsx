import { loadSettings } from "@speedai/config";
import { RunListView } from "../../components/power-views";

/** Power mode entry: the run list over the same log the simple mode projects. */
export default function PowerPage(): React.ReactElement {
  const { settings } = loadSettings();
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-4 px-4 py-6">
      <nav className="flex items-center gap-4">
        <a href="/" className="text-sm text-zinc-500 hover:text-[var(--accent)] dark:text-zinc-400">
          Overview
        </a>
        <span className="text-sm font-medium text-zinc-900 dark:text-zinc-100">Runs</span>
        <a href="/power/cases" className="text-sm text-zinc-500 hover:text-[var(--accent)] dark:text-zinc-400">
          Cases
        </a>
        <a href="/power/audit" className="text-sm text-zinc-500 hover:text-[var(--accent)] dark:text-zinc-400">
          Audit log
        </a>
      </nav>
      <RunListView refreshIntervalMs={settings.console.refreshIntervalMs} />
    </main>
  );
}
