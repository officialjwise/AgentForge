import type { Metadata } from "next";
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { PageHero } from "@/components/page/PageHero";
import { Container } from "@/components/ui/Container";
import { posts } from "@/content/blog";
import { pageMetadata } from "@/lib/metadata";

export const metadata: Metadata = pageMetadata({
  title: "Blog",
  description:
    "Notes from the AgentForge team on governed AI engineering, evidence and how the platform is being built.",
  path: "/blog",
});

export default function BlogIndex() {
  return (
    <>
      <PageHero
        eyebrow="Blog"
        title="Notes from the build."
        lead="Design decisions, engineering notes and the reasoning behind them."
      />
      <Container size="wide" className="pb-24">
        <ul className="divide-y divide-line border-y border-line">
          {posts.map((post) => (
            <li key={post.slug}>
              <Link
                href={`/blog/${post.slug}`}
                className="group grid gap-3 py-8 sm:grid-cols-[180px_minmax(0,1fr)_auto] sm:gap-10"
              >
                <time dateTime={post.date} className="font-mono text-[13px] text-subtle">
                  {post.date}
                </time>
                <span>
                  <span className="block text-xl text-fg group-hover:text-accent">
                    {post.title}
                  </span>
                  <span className="mt-2 block max-w-2xl leading-relaxed text-muted">
                    {post.summary}
                  </span>
                </span>
                <ArrowRight
                  aria-hidden="true"
                  className="hidden size-5 text-subtle transition-transform group-hover:translate-x-1 group-hover:text-fg sm:block"
                />
              </Link>
            </li>
          ))}
        </ul>
      </Container>
    </>
  );
}
