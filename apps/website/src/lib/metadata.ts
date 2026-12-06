import type { Metadata } from "next";
import { site } from "./site";

interface PageMetaInput {
  title: string;
  description: string;
  path: string;
  /** Internal pages (brand) are never indexed, even after launch. */
  noindex?: boolean;
}

/** Builds per-page metadata with honest defaults: canonical only when an origin is approved. */
export function pageMetadata({ title, description, path, noindex }: PageMetaInput): Metadata {
  return {
    title,
    description,
    alternates: site.hasCanonicalOrigin ? { canonical: path } : undefined,
    openGraph: {
      title: `${title} | ${site.name}`,
      description,
      url: path,
      siteName: site.name,
      type: "website",
    },
    twitter: { card: "summary_large_image", title: `${title} | ${site.name}`, description },
    robots: noindex || !site.indexable ? { index: false, follow: false } : undefined,
  };
}
