import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({
  notFound: vi.fn(() => {
    throw new Error("NOT_FOUND");
  }),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push() {}, replace() {}, back() {}, prefetch() {} }),
  usePathname: () => "/team-1/tasks",
  useSearchParams: () => new URLSearchParams(),
  notFound: nav.notFound,
}));

import Page, { generateMetadata } from "@/app/(live)/[org]/[section]/page.live";
import { LivePlannedSection } from "@/components/live/planned";
import { liveCrumbs } from "@/components/live/workspace/shell";
import { PLANNED_SECTIONS, PLANNED_SOURCE_TEXT, plannedSection } from "@/lib/planned-sections";
import { ENTRIES } from "@/preview/routes";

/** The addresses under an organization that have a live page of their own. */
const LIVE_ROUTES = new Set(["", "projects", "activity", "investigations"]);

/** The preview's workspace pages under an organization whose address is one segment deep. */
const PREVIEW_WORK_PAGES = ENTRIES.filter(
  (e) => e.kind === "page" && e.scope === "org" && e.settings === undefined,
).map((e) => e.path);

describe("the planned workspace pages", () => {
  it("cover every one-segment workspace page of the preview that has no live page", () => {
    const oneSegment = PREVIEW_WORK_PAGES.filter((p) => !p.includes("/"));
    const missing = oneSegment.filter((p) => !LIVE_ROUTES.has(p) && plannedSection(p) === null);
    expect(missing).toEqual([]);
  });

  it("never stand in for a page the live app has", () => {
    for (const p of LIVE_ROUTES) expect(plannedSection(p)).toBeNull();
    expect(plannedSection("settings")).toBeNull();
    expect(plannedSection("account")).toBeNull();
  });

  it("each answer one address, once", () => {
    const slugs = PLANNED_SECTIONS.map((s) => s.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const s of slugs) expect(s).toMatch(/^[a-z]+$/);
  });

  it("use customer words: no phase, milestone, fixture or sample", () => {
    const words = [
      ...PLANNED_SECTIONS.flatMap((s) => [s.title, s.shows, s.partly ?? ""]),
      ...Object.values(PLANNED_SOURCE_TEXT),
    ].join("\n");
    expect(words).not.toMatch(/\bPhase\b|\b\d[A-E]?\b|fixture|synthetic|sample|preview/i);
  });

  it("say that evidence pages wait for the evidence vault", () => {
    for (const slug of ["evidence", "timeline"]) {
      expect(plannedSection(slug)?.source).toBe("vault");
    }
    expect(PLANNED_SOURCE_TEXT.vault).toMatch(/evidence vault/);
    expect(PLANNED_SOURCE_TEXT.vault).toMatch(/not even an empty list/);
  });

  it("put the page in the breadcrumb, and not a record below it", () => {
    expect(liveCrumbs("/tasks", "/team-1", null)).toEqual([{ label: "Tasks" }]);
    expect(liveCrumbs("/evidence", "/team-1", null)).toEqual([{ label: "Evidence" }]);
    expect(liveCrumbs("/tasks/t-142", "/team-1", null)).toEqual([]);
    expect(liveCrumbs("/nothing-here", "/team-1", null)).toEqual([]);
  });
});

describe("the planned page route", () => {
  // A block, not an arrow that returns: vitest runs a function returned from beforeEach as a
  // teardown, and mockClear returns the mock, which throws.
  beforeEach(() => {
    nav.notFound.mockClear();
  });

  it("answers a planned address with its page", async () => {
    const element = await Page({ params: Promise.resolve({ org: "team-1", section: "tasks" }) });
    expect(element.props).toEqual({ section: plannedSection("tasks"), orgSlug: "team-1" });
    expect(nav.notFound).not.toHaveBeenCalled();
    expect(
      await generateMetadata({ params: Promise.resolve({ org: "team-1", section: "tasks" }) }),
    ).toEqual({ title: "Tasks" });
  });

  it("answers any other address at that depth as not found", async () => {
    for (const section of ["nothing-here", "settings", "Tasks"]) {
      await expect(Page({ params: Promise.resolve({ org: "team-1", section }) })).rejects.toThrow(
        "NOT_FOUND",
      );
    }
    expect(nav.notFound).toHaveBeenCalledTimes(3);
  });
});

describe("a planned page", () => {
  let host: HTMLDivElement;
  let root: Root | null = null;
  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
  });
  afterEach(() => {
    act(() => root?.unmount());
    root = null;
    host.remove();
  });

  function show(slug: string) {
    const section = plannedSection(slug);
    if (!section) throw new Error(`no planned section ${slug}`);
    root = createRoot(host);
    act(() => root!.render(<LivePlannedSection section={section} orgSlug="team-1" />));
    return section;
  }

  it("says what it will show and what has to be connected first, with no control", () => {
    const section = show("repositories");
    expect(host.querySelector("h1")?.textContent).toBe("Repositories");
    expect(host.textContent).toContain(section.shows);
    expect(host.querySelector("h2")?.textContent).toBe("Not available yet");
    expect(host.textContent).toContain(PLANNED_SOURCE_TEXT.repositories);
    expect(host.querySelectorAll("button, input, select, textarea")).toHaveLength(0);
    const links = [...host.querySelectorAll("a")];
    expect(links.map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["Go to Projects", "/team-1/projects"],
    ]);
  });

  it("points to the part that works already, where there is one", () => {
    show("environments");
    expect(host.textContent).toContain(PLANNED_SOURCE_TEXT.deployment);
    expect(host.textContent).toContain("Each project's environments");
  });

  it("shows nothing from the evidence vault", () => {
    show("evidence");
    expect(host.textContent).toContain(PLANNED_SOURCE_TEXT.vault);
    expect(host.querySelectorAll("table, ul, ol, li")).toHaveLength(0);
  });
});
