// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PanelHeader,
  Alert,
  Badge,
  Button,
  DataTable,
  Dialog,
  EmptyState,
  FixtureLabel,
  SegmentedControl,
  SelectField,
  Switch,
  TextField,
  buttonProps,
  cx,
} from "../src/react";

HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
  this.setAttribute("open", "");
};
HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) {
  this.removeAttribute("open");
  this.dispatchEvent(new Event("close"));
};

afterEach(() => cleanup());

describe("class helpers", () => {
  it("joins only truthy class names", () => {
    expect(cx("a", false, null, undefined, "b")).toBe("a b");
  });
  it("produces link-safe button attributes", () => {
    expect(buttonProps({ variant: "primary", size: "sm" })).toMatchObject({
      className: "af-btn",
      "data-variant": "primary",
      "data-size": "sm",
    });
  });
});

describe("Button", () => {
  it("is a real button with type=button by default", () => {
    render(<Button>Save</Button>);
    expect(screen.getByRole("button", { name: "Save" })).toHaveProperty("type", "button");
  });

  it("swallows activations while pending and announces busy (duplicate-submit protection)", () => {
    const onClick = vi.fn();
    render(
      <Button pending onClick={onClick}>
        Saving
      </Button>,
    );
    const button = screen.getByRole("button", { name: "Saving" });
    expect(button.getAttribute("aria-busy")).toBe("true");
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("runs the handler when not pending", () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Go</Button>);
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe("Badge", () => {
  it("pairs status tones with an icon and always has text", () => {
    const { container } = render(<Badge tone="danger">Failed</Badge>);
    expect(container.textContent).toBe("Failed");
    expect(container.querySelector("svg")).not.toBeNull();
  });
  it("has no icon for neutral tones", () => {
    const { container } = render(<Badge>Draft</Badge>);
    expect(container.querySelector("svg")).toBeNull();
  });
});

describe("Alert", () => {
  it("announces errors and warnings assertively, info and success politely", () => {
    render(
      <>
        <Alert tone="danger" title="Broke" />
        <Alert tone="info" title="FYI" />
      </>,
    );
    expect(screen.getByRole("alert").textContent).toContain("Broke");
    expect(screen.getByRole("status").textContent).toContain("FYI");
  });
});

describe("form fields", () => {
  it("links label, hint and error to the control and marks it invalid", () => {
    render(<TextField label="Name" hint="Shown everywhere." error="Required." />);
    const input = screen.getByLabelText("Name");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    const described = input.getAttribute("aria-describedby")?.split(" ") ?? [];
    expect(described).toHaveLength(2);
    const text = described.map((id) => document.getElementById(id)?.textContent).join("|");
    expect(text).toContain("Shown everywhere.");
    expect(text).toContain("Required.");
  });

  it("does not claim invalid when there is no error", () => {
    render(<TextField label="Name" />);
    expect(screen.getByLabelText("Name").getAttribute("aria-invalid")).toBeNull();
  });

  it("keeps a hidden label available to assistive technology", () => {
    render(
      <SelectField label="Rows per page" hideLabel>
        <option>10</option>
      </SelectField>,
    );
    expect(screen.getByRole("combobox", { name: "Rows per page" })).toBeTruthy();
    expect(screen.getByText("Rows per page").className).toContain("af-sr-only");
  });
});

describe("Switch", () => {
  it("is a switch with an accessible name that reports and toggles its state", () => {
    const onChange = vi.fn();
    render(<Switch label="Collapse sidebar" checked={false} onCheckedChange={onChange} />);
    const sw = screen.getByRole("switch", { name: "Collapse sidebar" });
    expect(sw.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(sw);
    expect(onChange).toHaveBeenCalledWith(true);
  });
});

describe("SegmentedControl", () => {
  it("is a named radio group and reports the chosen option", () => {
    const onChange = vi.fn();
    render(
      <SegmentedControl
        name="theme"
        legend="Theme"
        value="dark"
        options={[
          { value: "dark", label: "Dark" },
          { value: "light", label: "Light" },
        ]}
        onChange={onChange}
      />,
    );
    expect(screen.getByRole("group", { name: "Theme" })).toBeTruthy();
    expect((screen.getByRole("radio", { name: "Dark" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: "Light" }));
    expect(onChange).toHaveBeenCalledWith("light");
  });
});

describe("DataTable", () => {
  it("is a labelled, keyboard-focusable scroll region around a captioned table", () => {
    render(
      <DataTable caption="Projects">
        <tbody>
          <tr>
            <td>x</td>
          </tr>
        </tbody>
      </DataTable>,
    );
    const region = screen.getByRole("region", { name: "Projects" });
    expect(region.getAttribute("tabindex")).toBe("0");
    expect(screen.getByRole("table", { name: "Projects" })).toBeTruthy();
  });
});

describe("Dialog", () => {
  it("opens modally with its title as the accessible name, and closes on request", () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <Dialog open titleId="t" onClose={onClose}>
        <h2 id="t">Discard?</h2>
      </Dialog>,
    );
    const dialog = document.querySelector("dialog")!;
    expect(dialog.hasAttribute("open")).toBe(true);
    expect(dialog.getAttribute("aria-labelledby")).toBe("t");
    rerender(
      <Dialog open={false} titleId="t" onClose={onClose}>
        <h2 id="t">Discard?</h2>
      </Dialog>,
    );
    expect(dialog.hasAttribute("open")).toBe(false);
    expect(onClose).toHaveBeenCalled();
  });
});

describe("Dialog focus wrap (regression: Tab left a modal dialog in Chromium)", () => {
  const rects = HTMLElement.prototype.getClientRects;
  afterEach(() => {
    HTMLElement.prototype.getClientRects = rects;
  });
  function open() {
    // jsdom has no layout: report every element as rendered.
    HTMLElement.prototype.getClientRects = () => [{}] as unknown as DOMRectList;
    render(
      <Dialog
        open
        titleId="t"
        onClose={() => {}}
        actions={
          <>
            <button type="button">Cancel</button>
            <button type="button">Delete</button>
          </>
        }
      >
        <h2 id="t">Delete?</h2>
        <input aria-label="Reason" />
      </Dialog>,
    );
    return {
      dialog: document.querySelector("dialog")!,
      reason: screen.getByLabelText("Reason"),
      cancel: screen.getByText("Cancel"),
      del: screen.getByText("Delete"),
    };
  }
  it("Tab on the last element goes to the first", () => {
    const { dialog, reason, del } = open();
    del.focus();
    fireEvent.keyDown(dialog, { key: "Tab" });
    expect(document.activeElement).toBe(reason);
  });
  it("Shift+Tab on the first element goes to the last", () => {
    const { dialog, reason, del } = open();
    reason.focus();
    fireEvent.keyDown(dialog, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(del);
  });
  it("Tab in the middle is left to the browser", () => {
    const { dialog, reason } = open();
    reason.focus();
    const event = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    dialog.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });
  it("Tab after focus has left the dialog (to the body) returns to the first element", () => {
    const { reason } = open();
    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.activeElement).toBe(document.body);
    fireEvent.keyDown(document.body, { key: "Tab" });
    expect(document.activeElement).toBe(reason);
  });
  it("Shift+Tab after focus has left returns to the last element", () => {
    const { del } = open();
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.keyDown(document.body, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(del);
  });
  it("skips controls inside a disabled fieldset", () => {
    HTMLElement.prototype.getClientRects = () => [{}] as unknown as DOMRectList;
    render(
      <Dialog open titleId="t2" onClose={() => {}}>
        <h2 id="t2">Edit</h2>
        <button type="button">First</button>
        <fieldset disabled>
          <button type="button">Locked</button>
        </fieldset>
      </Dialog>,
    );
    const firstButton = screen.getByText("First");
    firstButton.focus();
    // "First" is the only usable control, so Tab is handled (wrapped) rather than passed to "Locked".
    expect(fireEvent.keyDown(firstButton, { key: "Tab" })).toBe(false);
    expect(document.activeElement).toBe(firstButton);
  });
  it("only the topmost open dialog acts", () => {
    HTMLElement.prototype.getClientRects = () => [{}] as unknown as DOMRectList;
    render(
      <>
        <Dialog open titleId="a" onClose={() => {}}>
          <h2 id="a">Under</h2>
          <button type="button">Under button</button>
        </Dialog>
        <Dialog open titleId="b" onClose={() => {}}>
          <h2 id="b">Top</h2>
          <button type="button">Top button</button>
        </Dialog>
      </>,
    );
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.keyDown(document.body, { key: "Tab" });
    expect(document.activeElement).toBe(screen.getByText("Top button"));
  });
  it("other keys are not touched", () => {
    const { dialog, del } = open();
    del.focus();
    const event = new KeyboardEvent("keydown", {
      key: "ArrowDown",
      bubbles: true,
      cancelable: true,
    });
    dialog.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(del);
  });
});

describe("nested Dialog (regression: closing an inner dialog closed the outer one too)", () => {
  // React passes a nested <dialog>'s close event on to the outer dialog's onClose handler.
  function Nested({ onOuterClose }: { onOuterClose: () => void }) {
    const [inner, setInner] = useState(false);
    return (
      <Dialog open titleId="outer" onClose={onOuterClose}>
        <h2 id="outer">Settings</h2>
        <button type="button" onClick={() => setInner(true)}>
          Change e-mail
        </button>
        <Dialog open={inner} titleId="inner" onClose={() => setInner(false)}>
          <h2 id="inner">Confirm it is you</h2>
          <button type="button" onClick={() => setInner(false)}>
            Cancel
          </button>
        </Dialog>
      </Dialog>
    );
  }
  it("leaves the outer dialog open and returns focus to the inner dialog's opener", () => {
    const onOuterClose = vi.fn();
    render(<Nested onOuterClose={onOuterClose} />);
    const [outer, inner] = Array.from(document.querySelectorAll("dialog"));
    const opener = screen.getByText("Change e-mail");
    opener.focus();
    fireEvent.click(opener);
    expect(inner!.hasAttribute("open")).toBe(true);
    screen.getByText("Cancel").focus();
    fireEvent.click(screen.getByText("Cancel"));
    expect(inner!.hasAttribute("open")).toBe(false);
    expect(onOuterClose).not.toHaveBeenCalled();
    expect(outer!.hasAttribute("open")).toBe(true);
    expect(document.activeElement).toBe(opener);
  });
  it("still closes the outer dialog when the outer one itself closes", () => {
    const onOuterClose = vi.fn();
    render(<Nested onOuterClose={onOuterClose} />);
    const outer = document.querySelector("dialog")!;
    outer.close();
    expect(onOuterClose).toHaveBeenCalledTimes(1);
  });
});

describe("PanelHeader actions", () => {
  it("sit in a wrapper that may shrink and wrap, with no inline flex rule", () => {
    render(<PanelHeader title="Members" actions={<button type="button">Invite</button>} />);
    const wrapper = screen.getByText("Invite").parentElement!;
    expect(wrapper.className).toBe("af-panel-actions");
    expect(wrapper.getAttribute("style")).toBeNull();
  });
});

describe("labels and empty states", () => {
  it("shows the mandatory fixture label by default", () => {
    render(<FixtureLabel />);
    expect(screen.getByText("Isolated fixture preview")).toBeTruthy();
  });
  it("renders an empty state with a heading and actions", () => {
    render(
      <EmptyState title="Nothing here" actions={<button type="button">Create</button>}>
        Start by creating one.
      </EmptyState>,
    );
    expect(screen.getByRole("heading", { name: "Nothing here" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Create" })).toBeTruthy();
  });
});
