import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

let search = new URLSearchParams();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push() {}, replace() {}, back() {}, prefetch() {} }),
  usePathname: () => "/auth/sign-in",
  useSearchParams: () => search,
}));

import { AuthScreen } from "@/components/screens/auth";
import { parseProviderDiscovery, signInOptions } from "@/lib/auth-providers";
import { PreviewProvider } from "@/preview/store";

describe("parseProviderDiscovery", () => {
  it("reads available methods and ignores unknown, duplicate and malformed entries", () => {
    const d = parseProviderDiscovery({
      methods: [
        { id: "google", available: true },
        { id: "github", available: false },
        { id: "password", available: true },
        { id: "google", available: false },
        { id: "apple", available: true },
        { id: "sso", available: "yes" },
        null,
        "github",
      ],
      client_secret: "never read",
    });
    expect(d.status).toBe("ok");
    expect(d.status === "ok" && [...d.available].sort()).toEqual(["google", "password"]);
  });

  it("treats anything else as discovery unavailable", () => {
    for (const body of [null, undefined, "", 42, [], {}, { methods: "google" }]) expect(parseProviderDiscovery(body).status, String(body)).toBe("unavailable");
  });
});

describe("signInOptions", () => {
  const ok = (...m: string[]) => signInOptions(parseProviderDiscovery({ methods: m.map((id) => ({ id, available: true })) }));
  it("email only: no social buttons, no divider", () => {
    expect(ok("password")).toEqual({ social: [], password: true, sso: false, divider: false, none: null });
  });
  it("Google only, GitHub only, both: approved order GitHub then Google", () => {
    expect(ok("google", "password").social).toEqual(["google"]);
    expect(ok("github", "password").social).toEqual(["github"]);
    expect(ok("google", "github", "password").social).toEqual(["github", "google"]);
    expect(ok("google", "github", "password").divider).toBe(true);
  });
  it("a missing social provider does not remove the others", () => {
    expect(ok("github", "password")).toMatchObject({ social: ["github"], password: true });
    expect(ok("google")).toMatchObject({ social: ["google"], password: false, divider: false, none: null });
  });
  it("nothing available, and discovery unavailable, offer no method", () => {
    expect(ok().none).toBe("no-method");
    expect(signInOptions({ status: "unavailable" })).toEqual({ social: [], password: false, sso: false, divider: false, none: "discovery-unavailable" });
  });
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
});

async function signInWith(providers: string | null): Promise<{ buttons: string[]; text: string }> {
  search = new URLSearchParams(providers ? { providers } : {});
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root!.render(<PreviewProvider><AuthScreen step="sign-in" /></PreviewProvider>));
  const buttons = [...container.querySelectorAll("button")].map((b) => b.textContent?.trim() ?? "").filter((t) => /^Continue with|^Try again/.test(t));
  return { buttons, text: container.textContent ?? "" };
}

describe("the sign-in screen follows discovery", () => {
  it("default: the approved screen (GitHub, Google, email, company SSO)", async () => {
    expect((await signInWith(null)).buttons).toEqual(["Continue with GitHub", "Continue with Google", "Continue with email", "Continue with company SSO"]);
  });
  it("email authentication only", async () => {
    const r = await signInWith("email");
    expect(r.buttons).toEqual(["Continue with email"]);
    expect(r.text).not.toMatch(/GitHub|Google|\bor\b/);
  });
  it("Google enabled", async () => {
    expect((await signInWith("google")).buttons).toEqual(["Continue with Google", "Continue with email"]);
  });
  it("GitHub enabled", async () => {
    expect((await signInWith("github")).buttons).toEqual(["Continue with GitHub", "Continue with email"]);
  });
  it("both social providers enabled", async () => {
    expect((await signInWith("social")).buttons).toEqual(["Continue with GitHub", "Continue with Google", "Continue with email"]);
  });
  it("provider discovery unavailable: no sign-in button, a way to try again", async () => {
    const r = await signInWith("unavailable");
    expect(r.buttons).toEqual(["Try again"]);
    expect(r.text).toContain("Sign-in options can’t be loaded");
  });
  it("an unknown scenario falls back to the default", async () => {
    expect((await signInWith("bogus")).buttons).toHaveLength(4);
  });
  it("never shows a password field", async () => {
    for (const p of [null, "email", "social"]) {
      await signInWith(p);
      expect(container!.querySelector('input[type="password"]')).toBeNull();
      act(() => root!.unmount());
      container!.remove();
      root = null;
      container = null;
    }
  });
});
