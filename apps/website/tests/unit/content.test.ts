import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { platforms } from "@/content/downloads";
import { faq } from "@/content/faq";
import { film, transcript } from "@/content/film";
import { comparison, plans } from "@/content/pricing";
import { phases } from "@/content/roadmap";
import { blogSlugs, docsSlugs, footerNav, legalSlugs, routes } from "@/content/routes";
import { site } from "@/lib/site";
import { changelog } from "@/content/changelog";

const appDir = join(__dirname, "../../src/app");

/** Maps a public path to the App Router file that serves it. */
function pageFileFor(path: string): string {
  if (path === "/") return join(appDir, "page.tsx");
  const [, first, second] = path.split("/");
  if (first === "docs" && second) return join(appDir, "docs/[slug]/page.tsx");
  if (first === "blog" && second) return join(appDir, "blog/[slug]/page.tsx");
  if (first === "legal" && second) return join(appDir, "legal/[slug]/page.tsx");
  return join(appDir, path.slice(1), "page.tsx");
}

describe("route registry", () => {
  it("has unique paths", () => {
    const paths = routes.map((r) => r.path);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it("has a page file for every registered route", () => {
    for (const r of routes) expect(existsSync(pageFileFor(r.path)), r.path).toBe(true);
  });

  it("registers every docs, blog and legal slug", () => {
    for (const s of docsSlugs) expect(routes.some((r) => r.path === `/docs/${s}`)).toBe(true);
    for (const s of blogSlugs) expect(routes.some((r) => r.path === `/blog/${s}`)).toBe(true);
    for (const s of legalSlugs) expect(routes.some((r) => r.path === `/legal/${s}`)).toBe(true);
  });

  it("marks only the brand page as internal", () => {
    expect(routes.filter((r) => r.internal).map((r) => r.path)).toEqual(["/brand"]);
  });
});

describe("footer", () => {
  it("has the 16 owner-requested groups, in order", () => {
    expect(footerNav.map((g) => g.label)).toEqual([
      "Product",
      "Forge IDE",
      "AI Agents",
      "Cloud Platform",
      "Security and Forensics",
      "Developers",
      "Documentation",
      "API and SDK",
      "Resources",
      "Blog and Changelog",
      "Enterprise",
      "Pricing",
      "Support",
      "Company",
      "Privacy and Legal",
      "System Status",
    ]);
  });

  it("links only to registered routes", () => {
    const paths = new Set(routes.map((r) => r.path));
    for (const group of footerNav) {
      expect(group.links.length, group.label).toBeGreaterThan(0);
      for (const link of group.links) {
        expect(paths.has(link.href.split("#")[0] ?? ""), `${group.label}: ${link.href}`).toBe(true);
      }
    }
  });

  it("invents no social accounts", () => {
    expect(site.social).toEqual([]);
  });
});

describe("honest availability", () => {
  it("lists no plan as available and shows no prices", () => {
    for (const plan of plans) {
      expect(plan.status).not.toBe("available");
      expect(plan.priceNote).not.toMatch(/[$€£₵]|\d/);
    }
  });

  it("lists no download target as available", () => {
    for (const p of platforms) expect(p.status).toBe("planned");
  });

  it("marks every phase after 0A as planned", () => {
    expect(phases[0]?.id).toBe("0A");
    for (const p of phases.slice(1)) expect(p.status).toBe("planned");
    expect(phases.map((p) => p.id)).toEqual([
      "0A",
      "0B",
      "1",
      "2",
      "3",
      "4",
      "5",
      "6",
      "7",
      "8",
      "9",
      "10",
      "11",
      "12",
      "13",
      "14",
    ]);
  });

  it("keeps comparison rows complete for every plan", () => {
    for (const group of comparison)
      for (const row of group.rows)
        for (const plan of plans) expect(row.values[plan.id]).toBeDefined();
  });

  it("dates every changelog entry in ISO format", () => {
    for (const e of changelog) expect(e.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("keeps FAQ answers free of em dashes", () => {
    for (const item of faq) expect(item.q + item.a).not.toMatch(/—/);
  });
});

describe("product film", () => {
  const publicDir = join(__dirname, "../../public");
  const vtt = () => readFileSync(join(publicDir, film.captions.src), "utf8");
  const norm = (s: string) => s.replace(/\s+/g, " ").trim();

  it("ships every file the player references", () => {
    const files = [
      ...film.sources.map((s) => s.src),
      film.captions.src,
      film.poster.src,
      film.poster.full,
    ];
    for (const f of files) expect(existsSync(join(publicDir, f)), f).toBe(true);
  });

  it("has captions that match the transcript word for word", () => {
    const cueText = vtt()
      .split(/\r?\n\r?\n/)
      .filter((block) => block.includes("-->"))
      .map((block) =>
        block
          .split(/\r?\n/)
          .filter((line) => !line.includes("-->") && !/^\d+$/.test(line))
          .join(" "),
      )
      .join(" ");
    expect(norm(cueText)).toBe(norm(transcript.flatMap((c) => c.lines).join(" ")));
  });

  it("keeps every caption inside the film", () => {
    const ends = [...vtt().matchAll(/--> (\d+):(\d+):(\d+\.\d+)/g)].map(
      ([, h, m, s]) => Number(h) * 3600 + Number(m) * 60 + Number(s),
    );
    expect(ends.length).toBeGreaterThan(0);
    expect(Math.max(...ends)).toBeLessThanOrEqual(film.durationSeconds + 1);
  });
});
