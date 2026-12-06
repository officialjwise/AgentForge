import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Callout } from "@/components/ui/Callout";
import { Container } from "@/components/ui/Container";
import { getLegalDoc } from "@/content/legal";
import { legalSlugs } from "@/content/routes";
import { pageMetadata } from "@/lib/metadata";
import { site } from "@/lib/site";

export const dynamicParams = false;

export function generateStaticParams() {
  return legalSlugs.map((slug) => ({ slug }));
}

export async function generateMetadata({ params }: PageProps<"/legal/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const doc = getLegalDoc(slug);
  if (!doc) return {};
  return pageMetadata({ title: doc.title, description: doc.summary, path: `/legal/${doc.slug}` });
}

export default async function LegalPage({ params }: PageProps<"/legal/[slug]">) {
  const { slug } = await params;
  const doc = getLegalDoc(slug);
  if (!doc) notFound();
  return (
    <Container size="prose" className="py-16 sm:py-24">
      <p className="text-eyebrow">Legal</p>
      <h1 id="page-title" className="text-headline mt-4 text-fg">
        {doc.title}
      </h1>
      <p className="mt-4 text-lg leading-relaxed text-muted">{doc.summary}</p>
      {doc.draft ? (
        <Callout tone="warning" className="mt-8" title="Draft, not in effect">
          This document has not been reviewed by counsel and is not a binding policy.
        </Callout>
      ) : null}
      <div className="prose-af mt-10 text-[15.5px]">{doc.body}</div>
      <p className="mt-12 border-t border-line pt-5 text-[13px] text-subtle">
        Last updated {site.contentDate}.
      </p>
    </Container>
  );
}
