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
 * Declining an invitation (3B plan: `POST /api/v1/invitations/decline`) joins nothing, releases the
 * held link token, and leaves the link unusable, shown as the same generic state as the four
 * unusable cases.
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

async function mount(token: string): Promise<void> {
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
    captured!.signIn();
    captured!.holdInvitationToken(token);
  });
  await act(async () =>
    root!.render(
      <PreviewProvider>
        <Capture onStore={keep} />
        <AuthScreen step="invitation" token={token} />
      </PreviewProvider>,
    ),
  );
}

const button = (name: string) =>
  [...container!.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);

describe("declining an invitation", () => {
  it("joins nothing, drops the held token and leaves the link unusable", async () => {
    await mount("orbit-sample");
    const data = () => captured!.get().data;
    const me = data().currentUserId;
    expect(container!.textContent).toContain("Join Orbit Freight");
    const memberships = data().memberships.filter((m) => m.userId === me).length;

    await act(async () => button("Decline")!.click());

    expect(data().memberships.filter((m) => m.userId === me)).toHaveLength(memberships);
    expect(data().memberships.some((m) => m.userId === me && m.orgId === "org-orbit")).toBe(false);
    expect(data().invitations.find((i) => i.id === "inv-orbit")?.status).not.toBe("pending");
    expect(captured!.heldInvitationToken()).toBeNull();
    expect(container!.textContent).toContain("This invitation can’t be used");
    expect(container!.textContent).not.toMatch(/Orbit Freight|ada@example\.test/);
    expect(button("Accept and join (simulated)")).toBeUndefined();
  });
});
