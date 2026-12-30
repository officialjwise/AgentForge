import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetSession } from "@/api/session";
import { LiveAuth } from "@/components/live/LiveAuth";
import { LiveConsole } from "@/components/live/LiveConsole";
import { PANELS } from "@/domain/panels";
import { openPage } from "@/lib/open-page";
import { json, problem, SESSION, staffMe } from "./live-answers";

const at = vi.hoisted(() => ({ pathname: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => at.pathname }));
vi.mock("@/lib/open-page", () => ({ openPage: vi.fn() }));
// The client keeps the fetch it was made with, so every test shares this one.
const answers = vi.hoisted(() => ({
  next: (() => {
    throw new Error("no answer");
  }) as (request: Request) => Response | Promise<Response>,
}));
vi.hoisted(() => {
  globalThis.fetch = (async (input: Request) => answers.next(input)) as typeof fetch;
});

const requests: string[] = [];

function serve(routes: Record<string, () => Response>) {
  answers.next = (request) => {
    const key = `${request.method} ${new URL(request.url).pathname}`;
    requests.push(key);
    const route = routes[key];
    if (!route) throw new Error(`Unexpected request: ${key}`);
    return route();
  };
}

const signedIn = (...roles: string[]) => ({
  "GET /admin/v1/auth/session": () => json(SESSION),
  "GET /admin/v1/me": () => json(staffMe(...roles)),
});

async function open(pathname: string) {
  at.pathname = pathname;
  await act(async () => {
    render(<LiveConsole />);
  });
  await answered();
}

/** The console has its answer. Until then it shows the check, which is a page with a `main` too. */
const answered = () =>
  waitFor(() =>
    expect(screen.getByRole("heading", { level: 1 }).textContent).not.toBe("Checking your sign-in"),
  );

/** A computer's width. The setup's window is a phone, where the menu is in the closed drawer. */
const phone = window.matchMedia;
function onAComputer() {
  window.matchMedia = (query) =>
    ({
      matches: query.includes("min-width"),
      media: query,
      addEventListener() {},
      removeEventListener() {},
    }) as unknown as MediaQueryList;
}
afterEach(() => {
  window.matchMedia = phone;
});

beforeEach(() => {
  resetSession();
  requests.length = 0;
  vi.mocked(openPage).mockClear();
});

describe("without a confirmed session", () => {
  it("asks for a sign-in that leads back to the page, and draws no console", async () => {
    serve({ "GET /admin/v1/auth/session": () => problem(401, "auth.unauthenticated") });
    await open("/approvals");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Sign in to the staff console",
    );
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe(
      "/admin/v1/auth/login?return=%2Fapprovals",
    );
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(requests).toEqual(["GET /admin/v1/auth/session"]);
  });

  it("says that a session has ended when it did", async () => {
    serve({ "GET /admin/v1/auth/session": () => problem(401, "auth.session_revoked") });
    await open("/");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Your session has ended");
  });

  it("does not call a silent API signed out, and tries again only when asked", async () => {
    serve({
      "GET /admin/v1/auth/session": () =>
        new Response("Internal Server Error", {
          status: 500,
          headers: { "X-Request-Id": "req-9" },
        }),
    });
    await open("/");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "The console cannot be reached",
    );
    expect(screen.getByText("req-9")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Sign in/ })).toBeNull();
    expect(requests).toHaveLength(1);

    serve(signedIn("platform_auditor"));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect((await screen.findByRole("heading", { level: 1, name: "Overview" })).tagName).toBe("H1");
  });

  it("says that the API did not answer only when it did not", async () => {
    const pages: [number, string][] = [
      [502, "The console cannot be reached"],
      [429, "Too many requests"],
      [400, "Your sign-in could not be checked"],
    ];
    for (const [status, title] of pages) {
      resetSession();
      serve({ "GET /admin/v1/auth/session": () => problem(status, "test.code") });
      at.pathname = "/";
      const view = render(<LiveConsole />);
      await answered();
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(title);
      expect(/did not answer/.test(document.body.textContent), title).toBe(status >= 500);
      expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
      expect(screen.queryByRole("link", { name: /Sign in/ })).toBeNull();
      view.unmount();
    }
  });

  it("does not open the console when the second read fails", async () => {
    serve({ ...signedIn(), "GET /admin/v1/me": () => problem(403, "auth.forbidden") });
    await open("/");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "This account cannot open the console",
    );
    expect(screen.queryByRole("navigation")).toBeNull();
  });
});

describe("with a session", () => {
  it("lists the pages of the person's roles, without the preview's walkthroughs", async () => {
    onAComputer();
    serve(signedIn("finance_administrator"));
    await open("/finance");
    const nav = screen.getByRole("navigation", { name: "Console" });
    const links = within(nav)
      .getAllByRole("link")
      .map((a) => a.textContent);
    expect(links.sort()).toEqual([
      "Approvals",
      "Audit trail",
      "Configuration",
      "Finance",
      "Infrastructure",
      "Organizations",
      "Overview",
    ]);
  });

  it("says on every page without its data why it is empty, and shows no figure and no control", async () => {
    for (const panel of PANELS.filter(
      (p) => p.id !== "walkthroughs" && p.serviceState !== "connected",
    )) {
      resetSession();
      serve(
        signedIn(
          "platform_owner",
          "super_administrator",
          "infrastructure_administrator",
          "security_administrator",
          "finance_administrator",
          "ai_operations_administrator",
          "release_manager",
          "customer_support_agent",
        ),
      );
      at.pathname = panel.href;
      const view = render(<LiveConsole />);
      await answered();
      const main = screen.getByRole("main");
      expect(within(main).getByRole("heading", { level: 1 }).textContent).toBe(panel.label);
      expect(within(main).getByRole("heading", { level: 2 }).textContent, panel.id).toBe(
        panel.serviceState === "not_built" ? "Not available yet" : "Not connected yet",
      );
      expect(main.textContent, panel.id).not.toMatch(/\d/);
      expect(within(main).queryAllByRole("button"), panel.id).toEqual([]);
      view.unmount();
    }
  });

  it("refuses a page outside the person's roles", async () => {
    serve(signedIn("customer_support_agent"));
    await open("/releases");
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(
      "Your roles do not include this page",
    );
  });

  it("tells somebody without a role that they have none", async () => {
    serve(signedIn());
    await open("/");
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("You have no staff role");
  });

  it("has no page for the walkthroughs", async () => {
    serve(signedIn("platform_owner"));
    await open("/walkthroughs");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Page not found");
  });
});

describe("signing out", () => {
  async function chooseSignOut() {
    fireEvent.click(screen.getAllByRole("button", { name: /^Account: Test Person/ })[0]!);
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));
    });
  }

  it("ends the session once and opens the page the API names", async () => {
    serve({
      ...signedIn("platform_owner"),
      "POST /admin/v1/sessions/current/revoke": () =>
        json({ end_session_url: "https://sign-in.example/end" }),
    });
    await open("/");
    await chooseSignOut();
    expect(openPage).toHaveBeenCalledExactlyOnceWith("https://sign-in.example/end");
    expect(requests.filter((r) => r.startsWith("POST"))).toHaveLength(1);
  });

  it("stays and says so when nothing confirmed it", async () => {
    serve({
      ...signedIn("platform_owner"),
      "POST /admin/v1/sessions/current/revoke": () => problem(502, "dependency.unavailable"),
    });
    await open("/");
    await chooseSignOut();
    expect(screen.getByRole("alert").textContent).toContain("You may still be signed in");
    expect(openPage).not.toHaveBeenCalled();
  });
});

describe("the sign-in pages", () => {
  it("explain the API's failure and keep the way back", () => {
    render(<LiveAuth flow="sign-in" returnTo="/staff" error="account_disabled" />);
    expect(screen.getByRole("alert").textContent).toContain("This staff account is suspended");
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe(
      "/admin/v1/auth/login?return=%2Fstaff",
    );
  });

  it("never show the text of an unknown error", () => {
    render(<LiveAuth flow="sign-in" error="<b>pay here</b>" />);
    expect(document.body.textContent).not.toContain("pay here");
    expect(screen.getByRole("alert").textContent).toContain("The sign-in did not work");
  });

  it("work signed out, without a request", () => {
    render(<LiveAuth flow="signed-out" />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("You are signed out");
    expect(screen.getByRole("link", { name: "Sign in again" })).toBeTruthy();
    expect(requests).toEqual([]);
  });
});
