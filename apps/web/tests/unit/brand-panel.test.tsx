import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push() {}, replace() {}, back() {}, prefetch() {} }),
  usePathname: () => "/auth/sign-in",
  useSearchParams: () => new URLSearchParams(),
}));

import { AuthScreen } from "@/components/screens/auth";
import { BRAND_PANEL } from "@/components/workspace/gates";
import { AUTH_STEPS, type AuthStep } from "@/preview/auth-steps";
import { PreviewProvider } from "@/preview/store";

/** The brand panel varies by journey (Daniel's direction for the hosted pages); only one picture is an example. */
let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
});

async function aside(step: AuthStep): Promise<HTMLElement> {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () =>
    root!.render(
      <PreviewProvider>
        <AuthScreen step={step} />
      </PreviewProvider>,
    ),
  );
  const el = container.querySelector<HTMLElement>('aside[aria-label="About AgentForge"]');
  expect(el).not.toBeNull();
  return el!;
}

describe("the brand panel", () => {
  it("has a panel for every signed-out step", () => {
    for (const step of AUTH_STEPS)
      expect(BRAND_PANEL[step], step).toMatch(/^(workflow|security|organization|quiet)$/);
  });

  it("sign-in and sign-up show the product loop, captioned \u201cExample workflow\u201d", async () => {
    for (const step of ["sign-in", "sign-up"] as const) {
      const el = await aside(step);
      expect(el.dataset.panel).toBe("workflow");
      expect(el.querySelector("figcaption")?.textContent).toBe("Example workflow");
      expect([...el.querySelectorAll(".auth-flow-label")].map((n) => n.textContent)).toEqual([
        "Task",
        "Plan",
        "Changes",
        "Tests",
        "Review",
      ]);
      act(() => root!.unmount());
      container!.remove();
      root = null;
    }
  });

  it("no panel says \u201cIllustrative example\u201d any more", async () => {
    for (const step of AUTH_STEPS) {
      const el = await aside(step);
      expect(el.textContent, step).not.toContain("Illustrative example");
      act(() => root!.unmount());
      container!.remove();
      root = null;
    }
  });

  it("verification, recovery and the second step show the security panel, with no example caption", async () => {
    for (const step of ["verify-email", "recover", "mfa", "mfa-recovery"] as const) {
      const el = await aside(step);
      expect(el.dataset.panel, step).toBe("security");
      expect(el.querySelector("figcaption"), step).toBeNull();
      expect(el.textContent).toContain("never in the workspace");
      act(() => root!.unmount());
      container!.remove();
      root = null;
    }
  });

  it("organization steps list the six server roles", async () => {
    const el = await aside("select-organization");
    expect(el.dataset.panel).toBe("organization");
    expect([...el.querySelectorAll(".auth-roles li")].map((n) => n.textContent)).toEqual([
      "Owner",
      "Admin",
      "Security analyst",
      "Billing manager",
      "Auditor",
      "Member",
    ]);
  });

  it("signed out, session expired and access denied show the brand line only", async () => {
    const el = await aside("signed-out");
    expect(el.dataset.panel).toBe("quiet");
    expect(el.querySelectorAll("li")).toHaveLength(0);
    expect(el.querySelector(".auth-tagline")?.textContent).toBe("From task to reviewed code.");
  });
});
