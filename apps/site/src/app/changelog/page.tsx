// The changelog: the repo's .changeset entries, rendered live. The changesets
// are the single source `changeset version` consumes — no parallel CHANGELOG.
import { listChangesets } from "@/lib/content";

export const dynamic = "force-dynamic";

const KIND_LABEL: Record<string, string> = { major: "Major", minor: "Minor", patch: "Patch" };

export default function Changelog(): React.ReactElement {
  const entries = listChangesets();
  return (
    <div className="mx-auto max-w-3xl px-6 py-12">
      <h1 className="text-3xl font-bold tracking-tight">Changelog</h1>
      <p className="mt-2 text-zinc-600 dark:text-zinc-400">
        Rendered live from the repository's <code>.changeset/</code> directory — the same entries
        the versioning tool consumes, so this page cannot drift from the repo.
      </p>
      {entries.length === 0 ? (
        <p className="mt-8 text-zinc-500">No pending changesets — everything released.</p>
      ) : (
        <ul className="mt-8 space-y-6">
          {entries.map((entry) => (
            <li key={entry.file} className="rounded-xl border border-zinc-200 p-5 dark:border-zinc-800">
              <div className="flex items-center gap-3 text-xs text-zinc-500">
                <span className="rounded-full border border-zinc-300 px-2 py-0.5 font-medium dark:border-zinc-700">
                  {KIND_LABEL[entry.kind] ?? entry.kind}
                </span>
                <code>{entry.packages.join(", ")}</code>
              </div>
              <p className="mt-2">{entry.summary}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
