import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApprovalDemo } from "@/components/demos/ApprovalDemo";
import { BackendSwitcher } from "@/components/demos/BackendSwitcher";
import { LifecycleDemo } from "@/components/demos/LifecycleDemo";
import { DocsSearch } from "@/components/docs/DocsSearch";
import { DownloadSelector } from "@/components/download/DownloadSelector";
import { PreviewLabel } from "@/components/ui/PreviewLabel";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { docsSearchIndex } from "@/content/docs";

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
