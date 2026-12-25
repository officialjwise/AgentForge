import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The browser client is created once per tab and keeps the fetch it was given, so the fake fetch is
 * installed before any module loads and dispatches to the current test's answers.
 */
const net = vi.hoisted(() => {
  const state = {
    answer: (): Response | Promise<Response> => {
      throw new Error("no answer set");
    },
    seen: [] as Request[],
  };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    state.seen.push(request);
    return state.answer();
  }) as typeof fetch;
  return state;
});

let search = new URLSearchParams();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push() {}, replace() {}, back() {}, prefetch() {} }),
  usePathname: () => "/auth/sign-in",
  useSearchParams: () => search,
}));

import {
  afterSignOut,
  apiReturn,
  signInError,
  signInHref,
  signOut,
  SIGNED_OUT_PATH,
} from "@/api/auth";
import { createApiClient } from "@/api/client";
import { getCsrfToken, setCsrfToken } from "@/api/csrf";
import { LiveSignIn, LiveSignedOut } from "@/components/live/auth";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": status >= 400 ? "application/problem+json" : "application/json",
    },
  });

const problem = (status: number, code: string) =>
  json(status, {
    type: "about:blank",
    title: "Refused",
    status,
    code,
    retryable: false,
    correlation_id: "req_live",
  });

describe("apiReturn", () => {
  it("keeps a workspace path and drops anything the API would refuse", () => {
    expect(apiReturn("/northwind/projects")).toBe("/northwind/projects");
    expect(apiReturn("/northwind?settings=account")).toBe("/northwind?settings=account");
    for (const bad of [
      null,
      "",
      "https://evil.example/x",
      "//evil.example",
      "/auth/sign-in",
      "/AUTH/sign-in",
      "/Auth",
      "/auth?step=x",
      "/./auth/sign-in",
      "/x/../auth/sign-in",
      "/x/../api/v1/me",
      "/x/%2E%2E/api/v1/me",
      "/x%2f..%2fapi/v1/me",
      "/%2f%2fevil.example",
      "/%5cevil.example",
      "///evil.example",
      "HTTP://evil.example/x",
      "/api/v1/me",
      "/API/v1/me",
      "/api?x=1",
      `/${"a".repeat(1024)}`,
    ]) {
      expect(apiReturn(bad), String(bad)).toBeNull();
    }
    expect(apiReturn("/apiary")).toBe("/apiary");
    expect(apiReturn("/authors/projects")).toBe("/authors/projects");
  });
});

describe("signInHref", () => {
  it("is a relative link to the API's sign-in, with only what was asked", () => {
    expect(signInHref()).toBe("/api/v1/auth/login");
    expect(signInHref({ returnTo: "/northwind/projects", provider: "github" })).toBe(
      "/api/v1/auth/login?return=%2Fnorthwind%2Fprojects&provider=github",
    );
    expect(signInHref({ prompt: "create" })).toBe("/api/v1/auth/login?prompt=create");
    expect(signInHref({ acr: "mfa", returnTo: "/x" })).toBe(
      "/api/v1/auth/login?return=%2Fx&acr=mfa",
    );
  });

  it("drops a return address the API would refuse", () => {
    expect(signInHref({ returnTo: "https://evil.example" })).toBe("/api/v1/auth/login");
    expect(signInHref({ returnTo: "/api/v1/me" })).toBe("/api/v1/auth/login");
  });
});

describe("afterSignOut", () => {
  it("follows the identity provider's sign-out address, or ends on the local page", () => {
    expect(afterSignOut("http://localhost:58080/realms/x/logout?id_token_hint=h")).toMatch(
      /^http:\/\/localhost:58080\/realms\/x\/logout/,
    );
    expect(afterSignOut(null)).toBe(SIGNED_OUT_PATH);
    expect(afterSignOut("")).toBe(SIGNED_OUT_PATH);
    expect(afterSignOut("javascript:alert(1)")).toBe(SIGNED_OUT_PATH);
    expect(afterSignOut("/somewhere")).toBe(SIGNED_OUT_PATH);
    expect(afterSignOut("https://user:pw@idp.example")).toBe(SIGNED_OUT_PATH);
  });

  it("follows plain http only to this machine", () => {
    expect(afterSignOut("https://idp.example/logout")).toBe("https://idp.example/logout");
    expect(afterSignOut("http://127.0.0.1:58080/logout")).toBe("http://127.0.0.1:58080/logout");
    expect(afterSignOut("http://[::1]:58080/logout")).toBe("http://[::1]:58080/logout");
    expect(afterSignOut("http://idp.example/logout")).toBe(SIGNED_OUT_PATH);
    expect(afterSignOut("http://localhost.example/logout")).toBe(SIGNED_OUT_PATH);
  });
});

describe("signInError", () => {
  it("reads the API's words and treats an unknown one as a failure", () => {
    expect(signInError(null)).toBeNull();
    expect(signInError("cancelled")).toBe("cancelled");
    expect(signInError("account_disabled")).toBe("account_disabled");
    expect(signInError("registration_closed")).toBe("registration_closed");
    expect(signInError("<script>")).toBe("failed");
    expect(signInError("constructor")).toBe("failed");
  });
});

describe("signOut", () => {
  const client = () => createApiClient({ baseUrl: "http://localhost:3200" });

  beforeEach(() => {
    net.seen = [];
    setCsrfToken("tok");
  });

  it("ends the session with the token, drops it and goes where the API says", async () => {
    net.answer = () => json(200, { end_session_url: "http://localhost:58080/logout" });
    const outcome = await signOut(client());
    expect(outcome).toEqual({ ok: true, next: "http://localhost:58080/logout" });
    expect(net.seen[0]?.method).toBe("POST");
    expect(new URL(net.seen[0]!.url).pathname).toBe("/api/v1/sessions/current/revoke");
    expect(net.seen[0]?.headers.get("X-CSRF-Token")).toBe("tok");
    expect(getCsrfToken()).toBeNull();
  });

  it("counts an already ended session as signed out", async () => {
    net.answer = () => problem(401, "auth.session_revoked");
    expect(await signOut(client())).toEqual({ ok: true, next: SIGNED_OUT_PATH });
  });

  it("reports any other refusal and still drops the token", async () => {
    net.answer = () => new Response("Internal Server Error", { status: 500 });
    const outcome = await signOut(client());
    expect(outcome.ok).toBe(false);
    expect(getCsrfToken()).toBeNull();
  });
});

describe("the live sign-in page", () => {
  let root: Root | null = null;
  let host: HTMLDivElement;

  beforeEach(() => {
    net.seen = [];
    host = document.createElement("div");
    document.body.append(host);
  });
  afterEach(() => {
    act(() => root?.unmount());
    root = null;
    host.remove();
    search = new URLSearchParams();
  });

  async function render(node: React.ReactNode) {
    await act(async () => {
      root = createRoot(host);
      root.render(node);
    });
    // Let the providers request settle.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  it("offers only the server's methods, as links to the API's sign-in, and no sample", async () => {
    search = new URLSearchParams("return=/northwind/projects");
    net.answer = () =>
      json(200, {
        methods: [
          { id: "github", available: true },
          { id: "google", available: false },
          { id: "password", available: true },
          { id: "sso", available: false },
        ],
        self_registration: true,
      });
    await render(<LiveSignIn mode="sign-in" />);
    expect(new URL(net.seen[0]!.url).pathname).toBe("/api/v1/auth/providers");
    const links = [...host.querySelectorAll<HTMLAnchorElement>("a.provider-btn")];
    expect(links.map((a) => a.textContent)).toEqual([
      "Continue with GitHub",
      "Continue with email",
    ]);
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "/api/v1/auth/login?return=%2Fnorthwind%2Fprojects&provider=github",
      "/api/v1/auth/login?return=%2Fnorthwind%2Fprojects",
    ]);
    expect(host.querySelector("form, input, button.provider-btn")).toBeNull();
    expect(host.textContent).not.toMatch(/Sample|Preview|simulat|example\.test/i);
    expect(host.textContent).toMatch(/Create an account/);
  });

  it("shows the API's error word and offers trying again when the options can't be read", async () => {
    search = new URLSearchParams("error=account_disabled");
    net.answer = () => new Response("Internal Server Error", { status: 500 });
    await render(<LiveSignIn mode="sign-in" />);
    expect(host.textContent).toMatch(/This account is disabled/);
    expect(host.textContent).toMatch(/Sign-in options can’t be loaded/);
    expect(host.querySelector("a.provider-btn")).toBeNull();
    // As in the approved design (offersSignUp): unknown is not "closed"; that page says why.
    expect(host.textContent).toMatch(/Create an account/);
  });

  it("asks for the registration on the create account page and says when it is closed", async () => {
    net.answer = () =>
      json(200, { methods: [{ id: "google", available: true }], self_registration: true });
    await render(<LiveSignIn mode="sign-up" />);
    expect(host.querySelector("a.provider-btn")?.getAttribute("href")).toBe(
      "/api/v1/auth/login?provider=google&prompt=create",
    );
    act(() => root?.unmount());
    root = null;
    net.answer = () =>
      json(200, { methods: [{ id: "google", available: true }], self_registration: false });
    await render(<LiveSignIn mode="sign-up" />);
    expect(host.textContent).toMatch(/Registration isn’t open/);
    expect(host.querySelector("a.provider-btn")).toBeNull();
  });

  it("drops a return address outside the workspace and says so", async () => {
    search = new URLSearchParams("return=https://evil.example/");
    net.answer = () => json(200, { methods: [{ id: "password", available: true }] });
    await render(<LiveSignIn mode="sign-in" />);
    expect(host.textContent).toMatch(/Return address ignored/);
    expect(host.querySelector("a.provider-btn")?.getAttribute("href")).toBe("/api/v1/auth/login");
  });

  it("the signed-out page calls nothing and has no preview footer", async () => {
    await render(<LiveSignedOut />);
    expect(net.seen).toHaveLength(0);
    expect(host.textContent).toMatch(/You’re signed out/);
    expect(host.textContent).not.toMatch(/Preview · Sample data|Back to the workspace preview/);
  });
});
