import type { MetadataRoute } from "next";
import { site } from "@/lib/site";

export const dynamic = "force-static";

/**
 * Private preview builds disallow all crawling. Indexing is enabled only when the owner sets
 * NEXT_PUBLIC_SITE_INDEXABLE=true together with an approved NEXT_PUBLIC_SITE_URL.
 */
export default function robots(): MetadataRoute.Robots {
  if (!site.indexable || !site.hasCanonicalOrigin) {
    return { rules: { userAgent: "*", disallow: "/" } };
  }
  return {
    rules: { userAgent: "*", allow: "/", disallow: "/brand" },
    sitemap: new URL("/sitemap.xml", site.origin).toString(),
  };
}
