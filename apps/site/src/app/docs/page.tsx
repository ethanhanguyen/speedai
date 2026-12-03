// The docs mirror index — the repo's docs/*.md, listed live.
import Link from "next/link";
import { listMirroredDocs } from "@/lib/content";

export const dynamic = "force-dynamic";

export default function DocsIndex(): React.ReactElement {
  const docs = listMirroredDocs();
  return (
    <div className="mx-auto max-w-3xl px-6 py-12">
      <h1 className="text-3xl font-bold tracking-tight">Docs</h1>
      <p className="mt-2 text-zinc-600 dark:text-zinc-400">
        These pages are rendered directly from the repository's <code>docs/</code> directory — the
        same files developers read on GitHub, never a copy that can drift.
      </p>
      <ul className="mt-8 divide-y divide-zinc-200 dark:divide-zinc-800">
        {docs.map((doc) => (
          <li key={doc.slug} className="py-3">
            <Link href={`/docs/${doc.slug}`} className="font-medium hover:underline">
              {doc.title}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
