import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

// A test file may opt into the node environment (`// @vitest-environment node`), which has no DOM.
const dom = typeof window !== "undefined";

if (dom)
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn((query: string) => ({
      matches: query.includes("reduce"),
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });

// jsdom does not implement the <dialog> methods.
if (dom) {
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
}

afterEach(() => {
  if (!dom) return;
  cleanup();
  localStorage.clear();
});
