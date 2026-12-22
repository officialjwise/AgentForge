import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push() {}, replace() {}, back() {}, prefetch() {} }),
  usePathname: () => "/auth/invitation",
  useSearchParams: () => new URLSearchParams(),
}));

import { AuthScreen } from "@/components/screens/auth";
import { PreviewProvider, useStore, type PreviewStore } from "@/preview/store";

/**
 * Public redemption answers 404 for unknown, expired, withdrawn and already-used invitations alike
 * (DEC-1D-160 (4)). Within one authentication state the screen must be identical for all four, and
 * it must not reveal the organization, an address or which of the four it is.
 */
let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
  localStorage.clear();
});

let captured: PreviewStore | null = null;
const keep = (store: PreviewStore) => {
  captured = store;
};
function Capture({ onStore }: { onStore: (store: PreviewStore) => void }) {
  const store = useStore();
  useEffect(() => onStore(store), [store, onStore]);
  return null;
}

async function render(token: string, setup: (store: PreviewStore) => void): Promise<string> {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <PreviewProvider>
        <Capture onStore={keep} />
      </PreviewProvider>,
    );
  });
  await act(async () => {
    captured!.setSampleData(true, false);
    setup(captured!);
  });
  await act(async () => {
    root!.render(
      <PreviewProvider>
        <Capture onStore={keep} />
        <AuthScreen step="invitation" token={token} />
      </PreviewProvider>,
    );
  });
  const html = container.querySelector("main")?.innerHTML ?? container.innerHTML;
  act(() => root!.unmount());
  container.remove();
  root = null;
  container = null;
  return html;
}

const CASES: { name: string; token: string; setup?: (s: PreviewStore) => void }[] = [
  { name: "unknown", token: "no-such-link" },
  { name: "expired", token: "expired-sample" },
  { name: "withdrawn", token: "withdrawn-sample" },
  { name: "already used", token: "orbit-sample", setup: (s) => s.acceptInvitation("inv-orbit") },
];

for (const signedIn of [true, false]) {
  describe(`invitation links that can't be used, ${signedIn ? "signed in" : "signed out"}`, () => {
    it("render identically for unknown, expired, withdrawn and already used", async () => {
      const out: Record<string, string> = {};
      for (const c of CASES) {
        out[c.name] = await render(c.token, (s) => {
          if (!signedIn) s.signOut();
          c.setup?.(s);
        });
      }
      const first = out.unknown;
      expect(first).toContain("This invitation can’t be used");
      for (const c of CASES) expect(out[c.name], c.name).toBe(first);
    });

    it("name no organization, address or status", async () => {
      const html = await render("withdrawn-sample", (s) => {
        if (!signedIn) s.signOut();
      });
      expect(html).not.toMatch(/Northwind|Orbit Freight|Harbor|@|example\.test|revoked|This invitation expired|was withdrawn|Join /);
      expect(html).toContain(signedIn ? "Your organizations" : "Sign in");
    });
  });
}

describe("a pending invitation still opens normally", () => {
  it("shows the organization to join", async () => {
    const html = await render("orbit-sample", () => {});
    expect(html).toContain("Join Orbit Freight");
  });
});
