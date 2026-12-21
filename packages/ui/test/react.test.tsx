// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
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
    expect(buttonProps({ variant: "primary", size: "sm" })).toMatchObject({ className: "af-btn", "data-variant": "primary", "data-size": "sm" });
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
