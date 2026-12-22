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
 * `/auth/invitation#token=…`: the token is read from the fragment, removed from the address bar
 * at once, held in memory only and never put back into a URL (the sign-in return path has none).
 */
let root: Root | null = null;
let container: HTMLDivElement | null = null;
let captured: PreviewStore | null = null;
const keep = (s: PreviewStore) => {
  captured = s;
};
function Capture({ onStore }: { onStore: (s: PreviewStore) => void }) {
  const store = useStore();
  useEffect(() => onStore(store), [store, onStore]);
  return null;
}

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
  captured = null;
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});

async function open(url: string, setup?: (s: PreviewStore) => void): Promise<HTMLDivElement> {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () =>
    root!.render(
      <PreviewProvider>
        <Capture onStore={keep} />
      </PreviewProvider>,
    ),
  );
  await act(async () => {
    captured!.setSampleData(true, false);
    setup?.(captured!);
  });
  window.history.replaceState(null, "", url);
  await act(async () =>
    root!.render(
      <PreviewProvider>
        <Capture onStore={keep} />
        <AuthScreen step="invitation" />
      </PreviewProvider>,
    ),
  );
  return container;
}

describe("invitation token in the URL fragment", () => {
  it("opens the invitation and removes the token from the address bar", async () => {
    const c = await open("/auth/invitation#token=orbit-sample");
    expect(c.textContent).toContain("Join Orbit Freight");
    expect(window.location.hash).toBe("");
    expect(window.location.pathname).toBe("/auth/invitation");
    expect(window.location.href).not.toContain("orbit-sample");
  });

  it("keeps the token out of browser storage and out of every link on the page", async () => {
    const c = await open("/auth/invitation#token=orbit-sample", (s) => s.signOut());
    expect(c.textContent).toContain("Join Orbit Freight");
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(document.cookie).not.toContain("orbit-sample");
    const hrefs = [...c.querySelectorAll("a")].map((a) => a.getAttribute("href") ?? "");
    expect(hrefs.some((h) => h.startsWith("/auth/sign-in?return="))).toBe(true);
    for (const h of hrefs) expect(h, h).not.toContain("orbit-sample");
  });

  it("survives the in-app sign-in round trip from memory, without a fragment", async () => {
    await open("/auth/invitation#token=orbit-sample", (s) => s.signOut());
    // Leave for sign-in and come back in the same session: same provider, a URL without any token.
    await act(async () =>
      root!.render(
        <PreviewProvider>
          <Capture onStore={keep} />
        </PreviewProvider>,
      ),
    );
    act(() => captured!.signIn());
    window.history.replaceState(null, "", "/auth/invitation");
    await act(async () =>
      root!.render(
        <PreviewProvider>
          <Capture onStore={keep} />
          <AuthScreen step="invitation" />
        </PreviewProvider>,
      ),
    );
    expect(container!.textContent).toContain("Join Orbit Freight");
    expect(container!.textContent).toContain("Accept and join (simulated)");
  });

  it("is gone after a reload (a new store), which shows the generic state", async () => {
    await open("/auth/invitation#token=orbit-sample");
    act(() => root!.unmount());
    container!.remove();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    window.history.replaceState(null, "", "/auth/invitation");
    await act(async () =>
      root!.render(
        <PreviewProvider>
          <AuthScreen step="invitation" />
        </PreviewProvider>,
      ),
    );
    expect(container.textContent).toContain("This invitation can’t be used");
  });

  it("shows the generic state for a malformed fragment and still removes it", async () => {
    const c = await open("/auth/invitation#token=<script>");
    expect(c.textContent).toContain("This invitation can’t be used");
    expect(window.location.hash).toBe("");
  });

  it("shows the generic state without any token", async () => {
    const c = await open("/auth/invitation");
    expect(c.textContent).toContain("This invitation can’t be used");
  });

  it("drops the held token on sign-out", async () => {
    await open("/auth/invitation#token=orbit-sample");
    expect(captured!.heldInvitationToken()).toBe("orbit-sample");
    act(() => captured!.signOut());
    expect(captured!.heldInvitationToken()).toBeNull();
  });
});
