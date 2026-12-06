import type { Metadata } from "next";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Container } from "@/components/ui/Container";
import { getPost } from "@/content/blog";
import { blogSlugs } from "@/content/routes";
import { pageMetadata } from "@/lib/metadata";

export const dynamicParams = false;

export function generateStaticParams() {
  return blogSlugs.map((slug) => ({ slug }));
}

export async function generateMetadata({ params }: PageProps<"/blog/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const post = getPost(slug);
  if (!post) return {};
  return pageMetadata({ title: post.title, description: post.summary, path: `/blog/${post.slug}` });
}

export default async function BlogPostPage({ params }: PageProps<"/blog/[slug]">) {
  const { slug } = await params;
  const post = getPost(slug);
  if (!post) notFound();
  return (
    <Container size="prose" className="py-16 sm:py-24">
      <Link
        href="/blog"
        className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg"
      >
        <ArrowLeft aria-hidden="true" className="size-3.5" />
        All posts
      </Link>
      <article className="mt-10">
        <header>
          <p className="font-mono text-[13px] text-subtle">
            <time dateTime={post.date}>{post.date}</time> · {post.author}
          </p>
          <h1 id="page-title" className="text-headline mt-4 text-fg">
            {post.title}
          </h1>
          <p className="mt-5 text-lg leading-relaxed text-muted">{post.summary}</p>
        </header>
        <div className="prose-af mt-12 border-t border-line pt-10 text-[16.5px]">{post.body}</div>
      </article>
    </Container>
  );
}
