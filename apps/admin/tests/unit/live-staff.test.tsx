import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { resetSession } from "@/api/session";
import type { StaffMemberDetail } from "@/api/staff";
import { LiveConsole } from "@/components/live/LiveConsole";
import { accountWords, authenticatorWords, originWords } from "@/lib/staff-words";
import { json, member, onAComputer, problem, SESSION, staffMe } from "./live-answers";

const at = vi.hoisted(() => ({ pathname: "/staff", search: "", replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => at.pathname,
  useRouter: () => ({ replace: at.replace }),
  useSearchParams: () => new URLSearchParams(at.search),
}));
// The client keeps the fetch it was made with, so every test shares this one.
const answers = vi.hoisted(() => ({
  next: (() => {
    throw new Error("no answer");
  }) as (request: Request) => Response | Promise<Response>,
}));
vi.hoisted(() => {
  globalThis.fetch = (async (input: Request) => answers.next(input)) as typeof fetch;
});

/** What reached the API besides the two reads about the session. */
const sent: string[] = [];
const ONE = member();
const PATH = `/admin/v1/staff/${ONE.id}`;

function serve(answer: () => Response, me: unknown = staffMe("platform_owner")) {
  answers.next = (request) => {
    const { pathname, search } = new URL(request.url);
    if (pathname.endsWith("/auth/session")) return json(SESSION);
    if (pathname.endsWith("/me")) return json(me);
    sent.push(`${request.method} ${pathname}${search}`);
    return answer();
  };
}
const page = (data: StaffMemberDetail[], next_cursor: string | null = null) =>
  json({ data, page: { next_cursor, has_more: next_cursor !== null } });

async function open(pathname = "/staff", search = "") {
  at.pathname = pathname;
  at.search = search;
  await act(async () => {
    render(<LiveConsole />);
  });
  await waitFor(() => expect(screen.queryByText(/^(Checking…|Loading )/)).toBeNull());
}
const main = () => screen.getByRole("main");
const press = (name: string) =>
  act(async () => {
    fireEvent.click(within(main()).getByRole("button", { name }));
  });

beforeEach(() => {
  resetSession();
  sent.length = 0;
  at.replace.mockClear();
});

describe("the list", () => {
  it("asks once for everybody and leads to each person", async () => {
    serve(() => page([ONE, member({ id: `stf_${"3".repeat(26)}`, name: null, roles: [] })]));
    await open();
    expect(sent).toEqual(["GET /admin/v1/staff?limit=25"]);
    const row = screen.getByRole("link", { name: /Second Person/ });
    expect(row.getAttribute("href")).toBe(`/staff/${ONE.id}`);
    for (const text of ["second@staff.example", "Security Administrator", "Active"])
      expect(row.textContent).toContain(text);
    expect(screen.getByRole("link", { name: /No role/ }).textContent).toContain(
      "second@staff.example",
    );
  });

  it("opens the view of the address, and an unknown one as everybody", async () => {
    serve(() => page([]));
    await open("/staff", "status=suspended");
    expect(sent).toEqual(["GET /admin/v1/staff?limit=25&status=suspended"]);
    expect(screen.getByText("Nobody is in this view.")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Active" }));
    expect(at.replace).toHaveBeenCalledExactlyOnceWith("/staff?status=active", { scroll: false });
  });

  it("searches only when asked, and keeps the text out of the address of the page", async () => {
    serve(() => page([]));
    await open();
    fireEvent.change(within(main()).getByRole("searchbox"), { target: { value: "  second " } });
    expect(sent).toHaveLength(1);
    await press("Search");
    expect(await screen.findByText("Nobody in this view matches your search.")).toBeTruthy();
    expect(sent.slice(1)).toEqual(["GET /admin/v1/staff?limit=25&q=second"]);
    expect(at.replace).not.toHaveBeenCalled();
  });

  it("never shows a failed read as an empty list, and reads again only when asked", async () => {
    serve(() => problem(502, "dependency.unavailable"));
    await open();
    expect(screen.getByRole("alert").textContent).toContain("cannot read the staff now");
    expect(screen.queryByText("Nobody here")).toBeNull();
    expect(sent).toHaveLength(1);
    serve(() => page([ONE]));
    await press("Try again");
    expect(await screen.findByRole("link", { name: /Second Person/ })).toBeTruthy();
    expect(sent).toHaveLength(2);
  });
});

describe("one person", () => {
  it("shows the roles, the account and what was before, and no control", async () => {
    serve(() =>
      json(
        member({
          former_roles: [
            {
              role: "release_manager",
              granted_at: "2026-11-01T10:00:00Z",
              ended_at: "2026-12-01T10:00:00Z",
              ended_by: { staff_id: SESSION.staff.id, name: "Test Person" },
              reason: "Moved to security.",
            },
          ],
          authenticators: [
            {
              id: `atr_${"1".repeat(26)}`,
              kind: "passkey",
              label: "Laptop",
              added_at: "2026-12-01T10:00:00Z",
              being_removed: true,
            },
          ],
        }),
      ),
    );
    await open(`/staff/${ONE.id}`);
    expect(sent).toEqual([`GET ${PATH}`]);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Second Person");
    for (const text of [
      "Security Administrator",
      "Runs out at 2027-03-01 10:00 UTC",
      "Release Manager",
      "Taken away by Test Person: Moved to security.",
      "Passkey, Laptop",
      "Being removed",
      "Ready",
    ])
      expect(main().textContent).toContain(text);
    expect(within(main()).queryAllByRole("button")).toEqual([]);
  });

  it("does not call a role taken away that ran out or was given again", async () => {
    const past = {
      role: "security_administrator" as const,
      granted_at: "2026-11-01T10:00:00Z",
      ended_at: "2026-12-01T10:00:00Z",
    };
    const by = { staff_id: SESSION.staff.id, name: "Test Person" };
    serve(() =>
      json(
        member({
          former_roles: [
            { ...past, ended_by: by, reason: "replaced" },
            { ...past, ended_by: null, reason: null },
          ],
        }),
      ),
    );
    await open(`/staff/${ONE.id}`);
    const rows = within(screen.getByRole("region", { name: "Former roles" }));
    const [again, over] = rows.getAllByRole("listitem");
    expect(again!.textContent).toContain("Given again with another end by Test Person");
    expect(over!.textContent).toContain("Ran out");
    expect(main().textContent).not.toMatch(/Taken away|replaced/);
  });

  it("does not let the roles of a suspended person look as if they counted", async () => {
    serve(() => json(member({ status: "suspended" })));
    await open(`/staff/${ONE.id}`);
    expect(main().textContent).toContain("None of them counts while the person is suspended.");
  });

  it("asks nothing for an address that nobody can have", async () => {
    serve(() => json(ONE));
    await open("/staff/STF-1");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Nobody to show");
    expect(sent).toEqual([]);
  });

  it("says the same for somebody who does not exist", async () => {
    serve(() => problem(404, "resource.not_found"));
    await open(`/staff/${ONE.id}`);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Nobody to show");
    expect(main().textContent).toContain("This page address belongs to no member of staff.");
  });
});

describe("who may read it", () => {
  const security = (can: string[]) => ({
    ...staffMe("security_administrator"),
    abilities: [{ action: "staff.read", class: "read", can }],
  });
  const menu = () =>
    within(screen.getByRole("navigation", { name: "Console" })).queryByRole("link", {
      name: "Staff and roles",
    });

  it("opens the page for a Security Administrator when the API lists it", async () => {
    onTestFinished(onAComputer());
    serve(() => page([ONE]), security(["read"]));
    await open();
    expect(screen.getByRole("link", { name: /Second Person/ })).toBeTruthy();
    expect(menu()).not.toBeNull();
  });

  it("does not open it otherwise, and asks nothing", async () => {
    onTestFinished(onAComputer());
    serve(() => page([ONE]), security([]));
    await open();
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(
      "Your roles do not include this page",
    );
    expect(menu()).toBeNull();
    expect(sent).toEqual([]);
  });
});

it("shows words that this console does not know as the API wrote them", () => {
  expect(originWords("import")).toBe("import");
  expect(accountWords("paused")).toBe("paused");
  expect(authenticatorWords("badge")).toBe("badge");
});
