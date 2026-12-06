import type { Metadata } from "next";
import { ArrowLeft, ArrowRight } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { docs, getDoc } from "@/content/docs";
import { docsSlugs } from "@/content/routes";
import { pageMetadata } from "@/lib/metadata";
import { site } from "@/lib/site";

export const dynamicParams = false;

export function generateStaticParams() {
  return docsSlugs.map((slug) => ({ slug }));
}

export async function generateMetadata({ params }: PageProps<"/docs/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const doc = getDoc(slug);
  if (!doc) return {};
  return pageMetadata({ title: doc.title, description: doc.summary, path: `/docs/${doc.slug}` });
}

export default async function DocPage({ params }: PageProps<"/docs/[slug]">) {
  const { slug } = await params;
  const doc = getDoc(slug);
  if (!doc) notFound();
  const index = docs.findIndex((d) => d.slug === doc.slug);
  const prev = docs[index - 1];
  const next = docs[index + 1];

  return (
    <div className="grid gap-12 xl:grid-cols-[minmax(0,1fr)_200px]">
      <article className="min-w-0 max-w-3xl">
        <nav aria-label="Breadcrumb" className="text-[13px] text-subtle">
          <ol className="flex items-center gap-2">
            <li>
              <Link href="/docs" className="hover:text-fg">
                Docs
              </Link>
            </li>
            <li aria-hidden="true">/</li>
            <li>{doc.group}</li>
          </ol>
        </nav>
        <h1 id="page-title" className="text-headline mt-4 text-fg">
          {doc.title}
        </h1>
        <p className="mt-4 text-lg leading-relaxed text-muted">{doc.summary}</p>
        <div className="prose-af mt-10 text-[15.5px]">{doc.body}</div>
        <p className="mt-12 border-t border-line pt-5 text-[13px] text-subtle">
          Describes planned behavior as of {site.contentDate}. Not a commitment to ship any feature
          on a given date.
        </p>
        <nav aria-label="Previous and next" className="mt-6 grid gap-3 sm:grid-cols-2">
          {prev ? (
            <Link
              href={`/docs/${prev.slug}`}
              className="group rounded-xl border border-line p-4 transition-colors hover:border-line-strong"
            >
              <span className="flex items-center gap-1.5 text-[12px] text-subtle">
                <ArrowLeft aria-hidden="true" className="size-3" /> Previous
              </span>
              <span className="mt-1 block text-fg">{prev.title}</span>
            </Link>
          ) : (
            <span />
          )}
          {next ? (
            <Link
              href={`/docs/${next.slug}`}
              className="group rounded-xl border border-line p-4 text-right transition-colors hover:border-line-strong"
            >
              <span className="flex items-center justify-end gap-1.5 text-[12px] text-subtle">
                Next <ArrowRight aria-hidden="true" className="size-3" />
              </span>
              <span className="mt-1 block text-fg">{next.title}</span>
            </Link>
          ) : null}
        </nav>
      </article>
      <aside className="hidden xl:block">
        <nav aria-label="On this page" className="sticky top-24 text-[13px]">
          <p className="text-eyebrow mb-3">On this page</p>
          <ul className="space-y-2">
            {doc.headings.map((h) => (
              <li key={h.id}>
                <a href={`#${h.id}`} className="text-muted hover:text-fg">
                  {h.text}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </aside>
    </div>
  );
}
