import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useModalFocusWrap } from "@/lib/focus-wrap";

function Harness() {
  useModalFocusWrap();
  return (
    <>
      <button type="button">Outside</button>
      <dialog open>
        <button type="button">First</button>
        <textarea aria-label="Reason" />
        <button type="button">Last</button>
      </dialog>
    </>
  );
}

const tab = (shiftKey = false) =>
  document.activeElement!.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true }),
  );

describe("modal focus wrap", () => {
  beforeEach(() => {
    // jsdom has no layout: report every element as rendered.
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([
      {} as DOMRect,
    ] as unknown as DOMRectList);
    // jsdom does not implement showModal: treat the open dialog as the modal one.
    const matches = Element.prototype.matches;
    vi.spyOn(HTMLDialogElement.prototype, "matches").mockImplementation(function (
      this: HTMLDialogElement,
      selector: string,
    ) {
      return selector === ":modal" ? this.open : matches.call(this, selector);
    });
  });
  afterEach(() => vi.restoreAllMocks());

  const button = (name: string) =>
    Array.from(document.querySelectorAll("button")).find((b) => b.textContent === name)!;

  it("moves Tab from the last control back to the first", () => {
    render(<Harness />);
    button("Last").focus();
    tab();
    expect(document.activeElement).toBe(button("First"));
  });

  it("moves Shift+Tab from the first control to the last", () => {
    render(<Harness />);
    button("First").focus();
    tab(true);
    expect(document.activeElement).toBe(button("Last"));
  });

  it("brings focus that escaped the dialog back into it", () => {
    render(<Harness />);
    button("Outside").focus();
    tab();
    expect(document.activeElement).toBe(button("First"));
  });

  it("does nothing when no dialog is modal", () => {
    vi.mocked(HTMLDialogElement.prototype.matches).mockReturnValue(false);
    render(<Harness />);
    button("Last").focus();
    tab();
    expect(document.activeElement).toBe(button("Last"));
  });

  it("leaves the shared Dialog, which wraps Tab itself, alone", () => {
    render(<Harness />);
    document.querySelector("dialog")!.classList.add("af-dialog");
    button("Last").focus();
    const event = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    document.activeElement!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(button("Last"));
  });

  it("leaves Tab between controls inside the dialog to the browser", () => {
    render(<Harness />);
    button("First").focus();
    const event = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    document.activeElement!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });
});
