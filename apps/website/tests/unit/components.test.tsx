import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApprovalDemo } from "@/components/demos/ApprovalDemo";
import { BackendSwitcher } from "@/components/demos/BackendSwitcher";
import { LifecycleDemo } from "@/components/demos/LifecycleDemo";
import { DocsSearch } from "@/components/docs/DocsSearch";
import { DownloadSelector } from "@/components/download/DownloadSelector";
import { FilmPlayer } from "@/components/film/FilmPlayer";
import { PreviewLabel } from "@/components/ui/PreviewLabel";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { docsSearchIndex } from "@/content/docs";
import { film, pickFilmSource } from "@/content/film";

vi.mock("next/navigation", () => ({ usePathname: () => "/" }));

describe("labels", () => {
  it("renders availability as visible text", () => {
    render(<StatusBadge status="planned" />);
    expect(screen.getByText("Planned")).toBeTruthy();
  });

  it("renders preview labels and disclaimers as visible text", () => {
    render(<PreviewLabel kind="illustrative-demo" withDisclaimer />);
    expect(screen.getByText("Illustrative demo")).toBeTruthy();
    expect(screen.getByText(/synthetic data/)).toBeTruthy();
  });
});

describe("LifecycleDemo", () => {
  it("is labeled and supports arrow, Home and End keys", () => {
    render(<LifecycleDemo />);
    expect(screen.getByText("Illustrative demo")).toBeTruthy();
    const tabs = screen.getAllByRole("tab");
    expect(tabs).toHaveLength(7);
    expect(tabs[0]?.getAttribute("aria-selected")).toBe("true");

    fireEvent.keyDown(tabs[0]!, { key: "ArrowRight" });
    expect(screen.getAllByRole("tab")[1]?.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(screen.getAllByRole("tab")[1]);

    fireEvent.keyDown(screen.getAllByRole("tab")[1]!, { key: "End" });
    expect(screen.getAllByRole("tab")[6]?.getAttribute("aria-selected")).toBe("true");

    fireEvent.keyDown(screen.getAllByRole("tab")[6]!, { key: "ArrowRight" });
    expect(screen.getAllByRole("tab")[0]?.getAttribute("aria-selected")).toBe("true");

    const panel = screen.getByRole("tabpanel");
    expect(within(panel).getByRole("heading", { name: "Requirements" })).toBeTruthy();
  });

  it("uses roving tabindex", () => {
    render(<LifecycleDemo />);
    const tabbable = screen.getAllByRole("tab").filter((t) => t.tabIndex === 0);
    expect(tabbable).toHaveLength(1);
  });
});

describe("ApprovalDemo", () => {
  it("approves, resets and denies with local state only", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    render(<ApprovalDemo />);
    fireEvent.click(screen.getByRole("button", { name: /approve this action/i }));
    expect(screen.getByText("Approved in this demo")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /reset demo/i }));
    fireEvent.click(screen.getByRole("button", { name: /deny/i }));
    expect(screen.getByText("Denied in this demo")).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("BackendSwitcher", () => {
  it("switches panels with the keyboard", () => {
    render(<BackendSwitcher />);
    const tabs = screen.getAllByRole("tab");
    expect(tabs[1]?.getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(tabs[1]!, { key: "ArrowLeft" });
    expect(screen.getAllByRole("tab")[0]?.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText(/visibly different guarantees/)).toBeTruthy();
  });
});

describe("DocsSearch", () => {
  it("filters pages by every word in the query", () => {
    render(<DocsSearch index={docsSearchIndex} />);
    const input = screen.getByLabelText("Search documentation");
    fireEvent.change(input, { target: { value: "custody" } });
    expect(screen.getByText("Evidence and provenance")).toBeTruthy();
    expect(screen.queryByText("Product surfaces")).toBeNull();
    fireEvent.change(input, { target: { value: "zzzz-no-match" } });
    expect(screen.getByText(/No pages match/)).toBeTruthy();
  });
});

describe("DownloadSelector", () => {
  it("never offers a working download", () => {
    render(<DownloadSelector />);
    const button = screen.getByRole("button", {
      name: /download unavailable/i,
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(document.querySelectorAll("a[href]")).toHaveLength(0);
    fireEvent.click(screen.getByLabelText(/Windows, x64/));
    expect(screen.getByText(/Windows, x64 · Stable channel/)).toBeTruthy();
  });
});

describe("FilmPlayer", () => {
  const playButton = /^Play the product film:\s*Watch AgentForge in action/;

  /** An IntersectionObserver the test drives by hand. */
  class ManualObserver {
    static last: ManualObserver | undefined;
    constructor(private readonly callback: IntersectionObserverCallback) {
      ManualObserver.last = this;
    }
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
    show(ratio: number) {
      this.callback(
        [{ intersectionRatio: ratio, isIntersecting: ratio > 0 } as IntersectionObserverEntry],
        this as unknown as IntersectionObserver,
      );
    }
  }

  /** Mocks media playback and lets the test decide what `paused` reports. */
  function mockMedia(playable: (type: string) => boolean = (t) => t.startsWith("video/mp4")) {
    const state = { paused: true };
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function () {
      state.paused = false;
      return Promise.resolve();
    });
    const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function () {
      state.paused = true;
    });
    vi.spyOn(HTMLMediaElement.prototype, "paused", "get").mockImplementation(() => state.paused);
    vi.spyOn(HTMLMediaElement.prototype, "canPlayType").mockImplementation((type: string) =>
      playable(type) ? "probably" : "",
    );
    return { play, pause };
  }

  function allowMotion() {
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query: string) =>
        ({
          matches: false,
          media: query,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        }) as unknown as MediaQueryList,
    );
    // setup.ts defines the stub as writable but not configurable, so assign instead of stubbing.
    window.IntersectionObserver = ManualObserver as unknown as typeof IntersectionObserver;
  }

  const inertObserver = window.IntersectionObserver;

  afterEach(() => {
    vi.restoreAllMocks();
    window.IntersectionObserver = inertObserver;
    Reflect.deleteProperty(navigator, "connection");
    ManualObserver.last = undefined;
  });

  it("under reduced motion loads no media until the visitor presses play", () => {
    const { play } = mockMedia();
    const { container } = render(<FilmPlayer />);
    const video = container.querySelector("video")!;

    expect(screen.getByText("Concept preview")).toBeTruthy();
    expect(video.getAttribute("src")).toBeNull();
    expect(video.getAttribute("preload")).toBe("none");
    expect(video.hasAttribute("autoplay")).toBe(false);
    expect(video.hasAttribute("controls")).toBe(false);
    expect(video.getAttribute("aria-hidden")).toBe("true");
    const track = video.querySelector("track")!;
    expect(track.getAttribute("kind")).toBe("captions");
    expect(track.hasAttribute("default")).toBe(true);
    expect(play).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: playButton }));

    expect(video.getAttribute("src")).toBe(film.sources[0]!.src);
    expect(video.muted).toBe(false);
    expect(play).toHaveBeenCalledTimes(1);
    expect(video.hasAttribute("controls")).toBe(true);
    expect(video.getAttribute("aria-hidden")).toBeNull();
    expect(document.activeElement).toBe(video);
    expect(screen.queryByRole("button", { name: playButton })).toBeNull();
  });

  it("falls back to WebM where H.264 is unavailable", () => {
    mockMedia((type) => type.startsWith("video/webm"));
    const { container } = render(<FilmPlayer />);
    fireEvent.click(screen.getByRole("button", { name: playButton }));
    expect(container.querySelector("video")!.getAttribute("src")).toBe(film.sources[2]!.src);
  });

  it("chooses the 720p file on narrow viewports", () => {
    expect(pickFilmSource(() => true, 390).quality).toBe("720p");
    expect(pickFilmSource(() => true, 767).quality).toBe("720p");
    expect(pickFilmSource(() => true, 768).src).toBe(film.sources[0]!.src);
    expect(pickFilmSource((t) => t.includes("webm"), 390).type).toContain("webm");
    // Nothing reports support: still return a file so the error message can link to it.
    expect(pickFilmSource(() => false, 1440).src).toBe(film.sources[0]!.src);
  });

  it("plays muted once it is on screen, pauses on request and restarts with sound", async () => {
    allowMotion();
    const { play, pause } = mockMedia();
    const { container } = render(<FilmPlayer />);
    const video = container.querySelector("video")!;

    // Not yet on screen: nothing is requested.
    await act(async () => ManualObserver.last!.show(0.2));
    expect(video.getAttribute("src")).toBeNull();
    expect(play).not.toHaveBeenCalled();

    await act(async () => ManualObserver.last!.show(1));
    expect(video.getAttribute("src")).toBe(film.sources[0]!.src);
    expect(video.muted).toBe(true);
    expect(play).toHaveBeenCalledTimes(1);
    expect(video.hasAttribute("controls")).toBe(false);
    expect(screen.queryByRole("button", { name: playButton })).toBeNull();
    fireEvent.play(video);

    // WCAG 2.2.2: a visible pause control for motion that started on its own.
    fireEvent.click(screen.getByRole("button", { name: /^Pause\s*the product film$/ }));
    expect(pause).toHaveBeenCalledTimes(1);
    fireEvent.pause(video);
    // Scrolling away and back does not restart what the visitor paused.
    await act(async () => ManualObserver.last!.show(0));
    await act(async () => ManualObserver.last!.show(1));
    expect(play).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: /^Play\s*the product film$/ }));
    expect(play).toHaveBeenCalledTimes(2);
    fireEvent.play(video);

    // Off screen: paused by the page, then resumed when it returns.
    await act(async () => ManualObserver.last!.show(0.1));
    expect(pause).toHaveBeenCalledTimes(2);
    await act(async () => ManualObserver.last!.show(0.8));
    expect(play).toHaveBeenCalledTimes(3);

    video.currentTime = 12;
    fireEvent.click(screen.getByRole("button", { name: "Watch with sound" }));
    expect(video.muted).toBe(false);
    expect(video.currentTime).toBe(0);
    expect(play).toHaveBeenCalledTimes(4);
    expect(video.hasAttribute("controls")).toBe(true);
    expect(document.activeElement).toBe(video);
    expect(screen.queryByRole("button", { name: "Watch with sound" })).toBeNull();

    // With sound on, leaving the screen pauses and coming back does not resume by itself.
    await act(async () => ManualObserver.last!.show(0));
    expect(pause).toHaveBeenCalledTimes(3);
    await act(async () => ManualObserver.last!.show(1));
    expect(play).toHaveBeenCalledTimes(4);
  });

  it("invites a replay with sound when the muted run ends", async () => {
    allowMotion();
    mockMedia();
    const { container } = render(<FilmPlayer />);
    const video = container.querySelector("video")!;
    await act(async () => ManualObserver.last!.show(1));
    fireEvent.ended(video);
    fireEvent.click(screen.getByRole("button", { name: /^Watch again with sound/ }));
    expect(video.muted).toBe(false);
    expect(video.hasAttribute("controls")).toBe(true);
  });

  it("does not start by itself for data-saving or slow connections", async () => {
    allowMotion();
    const { play } = mockMedia();
    for (const connection of [{ saveData: true }, { effectiveType: "3g" }]) {
      Object.defineProperty(navigator, "connection", { value: connection, configurable: true });
      const { container, unmount } = render(<FilmPlayer />);
      await act(async () => ManualObserver.last!.show(1));
      expect(container.querySelector("video")!.getAttribute("src")).toBeNull();
      expect(screen.getByRole("button", { name: playButton })).toBeTruthy();
      unmount();
    }
    expect(play).not.toHaveBeenCalled();
  });

  it("keeps the poster when the browser refuses automatic playback", async () => {
    allowMotion();
    mockMedia();
    vi.spyOn(HTMLMediaElement.prototype, "play").mockRejectedValue(new Error("NotAllowedError"));
    render(<FilmPlayer />);
    await act(async () => ManualObserver.last!.show(1));
    expect(screen.getByRole("button", { name: playButton })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Watch with sound" })).toBeNull();
  });
});
