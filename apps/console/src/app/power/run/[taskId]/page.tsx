import { RunDetailView } from "../../../../components/power-views";

/** One run: trace viewer (full log) + replay player (step-through from the log). */
export default async function RunPage({ params }: { params: Promise<{ taskId: string }> }): Promise<React.ReactElement> {
  const { taskId } = await params;
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-4 px-4 py-6">
      <nav className="flex items-center gap-4">
        <a href="/power" className="text-sm text-zinc-500 hover:text-[var(--accent)] dark:text-zinc-400">
          Runs
        </a>
        <span className="text-sm font-medium text-zinc-900 dark:text-zinc-100">Run {taskId}</span>
      </nav>
      <RunDetailView taskId={taskId} />
    </main>
  );
}
