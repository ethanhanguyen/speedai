// One mirrored doc, rendered from the repo's docs/ directory at request time.
// Markdown via `marked` — the only content dependency this app carries.
import Link from "next/link";
import { notFound } from "next/navigation";
import { marked } from "marked";
import { docSourceUrl, listMirroredDocs, readMirroredDoc } from "@/lib/content";

export const dynamic = "force-dynamic";

export function generateStaticParams(): Array<{ slug: string }> {
  return listMirroredDocs().map((doc) => ({ slug: doc.slug }));
}

export default async function MirroredDoc({ params }: { params: Promise<{ slug: string }> }): Promise<React.ReactElement> {
  const { slug } = await params;
  const doc = readMirroredDoc(slug);
  if (!doc) notFound();
  const html = await marked(doc.markdown);
  const others = listMirroredDocs();

  return (
    <div className="mx-auto grid max-w-6xl gap-10 px-6 py-12 lg:grid-cols-[220px_1fr]">
      <nav className="text-sm">
        <Link href="/docs" className="font-medium hover:underline">
          ← All docs
        </Link>
        <ul className="mt-4 space-y-2 text-zinc-600 dark:text-zinc-400">
          {others.map((entry) => (
            <li key={entry.slug}>
              <Link
                href={`/docs/${entry.slug}`}
                className={entry.slug === slug ? "font-medium text-zinc-900 underline dark:text-zinc-100" : "hover:underline"}
              >
                {entry.title}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <article>
        <p className="mb-4 text-xs text-zinc-500">
          Mirrored from{" "}
          <a href={docSourceUrl(slug)} className="underline">
            docs/{slug}.md
          </a>
        </p>
        <div className="prose max-w-none" dangerouslySetInnerHTML={{ __html: html }} />
      </article>
    </div>
  );
}
