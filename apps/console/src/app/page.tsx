import { loadSettings } from "@speedai/config";
import { SimpleView } from "../components/simple-view";

/** Simple mode home — business language only; all data is a live log projection. */
export default function HomePage(): React.ReactElement {
  const { settings } = loadSettings();
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-4 px-4 py-6">
      <nav className="flex items-center gap-4">
        <span className="text-lg font-semibold" style={{ color: "var(--accent)" }}>
          {settings.console.theme.appName}
        </span>
        <span className="text-sm font-medium text-zinc-900 dark:text-zinc-100">Overview</span>
        <a href="/power" className="text-sm text-zinc-500 hover:text-[var(--accent)] dark:text-zinc-400">
          Advanced
        </a>
      </nav>
      <SimpleView refreshIntervalMs={settings.console.refreshIntervalMs} actor={settings.console.actor} />
    </main>
  );
}
