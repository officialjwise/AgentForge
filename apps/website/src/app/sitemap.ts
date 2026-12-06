import type { MetadataRoute } from "next";
import { routes } from "@/content/routes";
import { site } from "@/lib/site";

export const dynamic = "force-static";

/** Public routes only. Internal reference pages are excluded. */
export default function sitemap(): MetadataRoute.Sitemap {
  return routes
    .filter((r) => !r.internal)
    .map((r) => ({
      url: new URL(r.path, site.origin).toString(),
      lastModified: site.contentDate,
      changeFrequency: "monthly",
      priority: r.path === "/" ? 1 : r.section === "product" ? 0.8 : 0.5,
    }));
}
