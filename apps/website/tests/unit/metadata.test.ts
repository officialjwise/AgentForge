import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function load() {
  const { pageMetadata } = await import("@/lib/metadata");
  const { site } = await import("@/lib/site");
  return { pageMetadata, site };
}

describe("pageMetadata", () => {
  it("emits no canonical URL and disables indexing by default", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SITE_INDEXABLE", "");
    const { pageMetadata, site } = await load();
    const meta = pageMetadata({ title: "T", description: "D", path: "/x" });
    expect(site.hasCanonicalOrigin).toBe(false);
    expect(meta.alternates).toBeUndefined();
    expect(meta.robots).toEqual({ index: false, follow: false });
  });

  it("emits a canonical URL and allows indexing only when both are configured", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://example.test");
    vi.stubEnv("NEXT_PUBLIC_SITE_INDEXABLE", "true");
    const { pageMetadata } = await load();
    const meta = pageMetadata({ title: "T", description: "D", path: "/x" });
    expect(meta.alternates).toEqual({ canonical: "/x" });
    expect(meta.robots).toBeUndefined();
  });

  it("never indexes internal pages", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://example.test");
    vi.stubEnv("NEXT_PUBLIC_SITE_INDEXABLE", "true");
    const { pageMetadata } = await load();
    expect(
      pageMetadata({ title: "T", description: "D", path: "/brand", noindex: true }).robots,
    ).toEqual({
      index: false,
      follow: false,
    });
  });
});
