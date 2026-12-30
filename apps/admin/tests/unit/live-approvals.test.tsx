import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Approval } from "@/api/approvals";
import { resetSession } from "@/api/session";
import { VERDICT } from "@/components/live/DecisionDialog";
import { LiveConsole } from "@/components/live/LiveConsole";
import { outcome, refusal, textError } from "@/lib/approval-words";
import { approval, json, problem, SESSION, staffMe } from "./live-answers";

const at = vi.hoisted(() => ({ pathname: "/approvals", search: "", replace: vi.fn() }));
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

interface Sent {
  call: string;
  key: string | null;
  csrf: string | null;
  body: unknown;
}
/** What reached the API besides the two reads about the session. */
const sent: Sent[] = [];
type Route = () => Response | Promise<Response>;

function serve(routes: Record<string, Route>) {
  const all: Record<string, Route> = {
    "GET /admin/v1/auth/session": () => json(SESSION),
    "GET /admin/v1/me": () => json(staffMe("platform_owner")),
    ...routes,
  };
  answers.next = async (request) => {
    const { pathname, search } = new URL(request.url);
    const call = `${request.method} ${pathname}`;
    if (!/\/(session|me)$/.test(pathname))
      sent.push({
        call: call + search,
        key: request.headers.get("Idempotency-Key"),
        csrf: request.headers.get("X-CSRF-Token"),
        body: request.method === "POST" ? await request.json() : null,
      });
    const route = all[call];
    if (!route) throw new Error(`Unexpected request: ${call}`);
    return route();
  };
}

const ONE = approval();
const PATH = `/admin/v1/approvals/${ONE.id}`;
const page = (data: Approval[], next_cursor: string | null = null) =>
  json({ data, page: { next_cursor, has_more: next_cursor !== null } });
const posts = () => sent.filter((s) => s.call.startsWith("POST"));
const press = (name: string, where: HTMLElement = document.body) =>
  act(async () => {
    fireEvent.click(within(where).getByRole("button", { name }));
  });
const dialog = () => screen.getByRole("dialog");
const write = (text: string) =>
  fireEvent.change(within(dialog()).getByRole("textbox"), { target: { value: text } });

async function open(pathname: string, search = "") {
  at.pathname = pathname;
  at.search = search;
  await act(async () => {
    render(<LiveConsole />);
  });
  await waitFor(() => expect(screen.queryByText(/^(Checking…|Loading )/)).toBeNull());
}
const openRequest = () => open(`/approvals/${ONE.id}`);

beforeEach(() => {
  resetSession();
  sent.length = 0;
  at.replace.mockClear();
});

describe("the list", () => {
  it("asks once for what the person can decide, and leads to each request", async () => {
    serve({ "GET /admin/v1/approvals": () => page([ONE]) });
    await open("/approvals");
    expect(sent.map((s) => s.call)).toEqual(["GET /admin/v1/approvals?view=to_decide&limit=25"]);
    const row = screen.getByRole("link", { name: /Give a member of staff a role/ });
    expect(row.getAttribute("href")).toBe(`/approvals/${ONE.id}`);
    for (const text of ["Second Person", "Third Person", "Waiting for a decision", "Class C"])
      expect(row.textContent).toContain(text);
    expect(row.textContent).toContain("Can be decided until 2026-12-30 09:00 UTC");
  });

  it("opens the view of the address, and an unknown one as the first", async () => {
    serve({ "GET /admin/v1/approvals": () => page([]) });
    await open("/approvals", "view=mine");
    expect(sent[0]!.call).toContain("view=mine");
    expect(screen.getByText("You have not asked for anything that needs a decision.")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "All" }));
    expect(at.replace).toHaveBeenCalledExactlyOnceWith("/approvals?view=all", { scroll: false });
  });

  it("never shows a failed read as an empty list, and reads again only when asked", async () => {
    serve({ "GET /admin/v1/approvals": () => problem(502, "dependency.unavailable") });
    await open("/approvals");
    expect(screen.getByRole("alert").textContent).toContain("cannot read the requests now");
    expect(screen.queryByText("Nothing here")).toBeNull();
    expect(sent).toHaveLength(1);
    serve({ "GET /admin/v1/approvals": () => page([]) });
    await press("Try again");
    expect(await screen.findByText("Nothing here")).toBeTruthy();
    expect(sent).toHaveLength(2);
  });

  it("reads the next part when asked, and keeps the first when that fails", async () => {
    serve({ "GET /admin/v1/approvals": () => page([ONE], "next-1") });
    await open("/approvals");
    serve({ "GET /admin/v1/approvals": () => problem(500, "internal.error") });
    await press("Show more");
    expect(screen.getByRole("alert").textContent).toContain("cannot read the next requests now");
    expect(screen.getAllByRole("link", { name: /Give a member/ })).toHaveLength(1);
    const second = approval({ id: `apr_${"3".repeat(26)}`, title: "Stop a recovery" });
    serve({ "GET /admin/v1/approvals": () => page([second]) });
    await press("Try again");
    expect(await screen.findByRole("link", { name: /Stop a recovery/ })).toBeTruthy();
    expect(screen.getAllByRole("link", { name: /Give a member/ })).toHaveLength(1);
    expect(sent.slice(1).every((s) => s.call.includes("cursor=next-1"))).toBe(true);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });
});

describe("one request", () => {
  it("offers exactly what the API allows", async () => {
    for (const can of [["approve", "reject"], ["cancel"], []] as Approval["can"][]) {
      resetSession();
      serve({ [`GET ${PATH}`]: () => json(approval({ can })) });
      at.pathname = `/approvals/${ONE.id}`;
      const view = render(<LiveConsole />);
      await screen.findByRole("heading", { level: 1, name: ONE.title });
      const names = within(screen.getByRole("main"))
        .queryAllByRole("button")
        .map((b) => b.textContent);
      const words = { approve: "Approve", reject: "Reject", cancel: "Withdraw" };
      expect(names).toEqual(can.map((c) => words[c]));
      view.unmount();
    }
  });

  it("leaves out a decision that this console does not know", async () => {
    const newer = "postpone" as Approval["can"][number];
    serve({ [`GET ${PATH}`]: () => json(approval({ can: ["reject", newer] })) });
    await openRequest();
    const main = within(screen.getByRole("main"));
    expect(main.getAllByRole("button").map((b) => b.textContent)).toEqual(["Reject"]);
  });

  it("does not blame the roles when it knows no decision that is offered", async () => {
    const newer = "postpone" as Approval["can"][number];
    serve({ [`GET ${PATH}`]: () => json(approval({ can: [newer] })) });
    await openRequest();
    const main = within(screen.getByRole("main"));
    expect(main.queryAllByRole("button")).toEqual([]);
    expect(main.getByText(/does not know the decision/)).toBeTruthy();
    expect(main.queryByText(/Your roles do not let you/)).toBeNull();
  });

  it("does not say that somebody else decides what one person does alone", async () => {
    const own = { requested_by: { staff_id: SESSION.staff.id, name: SESSION.staff.name } };
    const held = approval({
      ...own,
      class: "B",
      mode: "single_operator",
      state: "cooling_off",
      held_until: "2026-12-29T09:00:00Z",
      can: ["cancel"],
    });
    serve({ [`GET ${PATH}`]: () => json(held) });
    await openRequest();
    const main = screen.getByRole("main");
    expect(main.textContent).toContain("You asked for this alone. You can withdraw it until");
    expect(main.textContent).not.toContain("somebody else has to decide");
    // It happens at that time by itself, so nobody has until the end of the request.
    expect(main.textContent).toContain("It happens at 2026-12-29 09:00 UTC");
    expect(main.textContent).not.toContain("Can be decided until");
  });

  it("does not blame the roles when the time to decide is over", async () => {
    const fromNow = (ms: number) => new Date(Date.now() + ms).toISOString();
    at.pathname = `/approvals/${ONE.id}`;
    for (const [expires_at, said, unsaid] of [
      [fromNow(-30_000), "The time to decide it is over.", "Your roles do not let you"],
      [fromNow(60_000), "Your roles do not let you", "The time to decide it is over."],
    ] as const) {
      resetSession();
      serve({ [`GET ${PATH}`]: () => json(approval({ can: [], expires_at })) });
      const view = render(<LiveConsole />);
      await screen.findByRole("heading", { level: 1, name: ONE.title });
      const text = screen.getByRole("main").textContent;
      expect(text).toContain(said);
      expect(text).not.toContain(unsaid);
      view.unmount();
    }
  });

  it("asks nothing for an address that no request can have", async () => {
    serve({});
    await open("/approvals/APR-1051");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("No request to show");
    expect(sent).toEqual([]);
  });

  it("says the same for a request that does not exist and one that is hidden", async () => {
    serve({ [`GET ${PATH}`]: () => problem(404, "resource.not_found") });
    await openRequest();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("No request to show");
  });

  it("names why it was closed and shows no control", async () => {
    serve({
      [`GET ${PATH}`]: () =>
        json(approval({ state: "cancelled", close_reason: "target_changed", can: [] })),
    });
    await openRequest();
    expect(screen.getByText("What it is about has changed since somebody asked.")).toBeTruthy();
    expect(within(screen.getByRole("main")).queryAllByRole("button")).toEqual([]);
  });
});

describe("deciding", () => {
  it("sends one approval with its key and token, and says what the API said", async () => {
    serve({
      [`GET ${PATH}`]: () => json(ONE),
      [`POST ${PATH}/approve`]: () => json(approval({ state: "executed", can: [] })),
    });
    await openRequest();
    await press("Approve");
    expect(posts()).toEqual([]);
    write("  Agreed\nfor   January ");
    await press("Approve", dialog());
    expect(posts()).toEqual([
      {
        call: `POST ${PATH}/approve`,
        key: expect.stringMatching(/^[0-9a-f-]{36}$/) as string,
        csrf: SESSION.csrf_token,
        body: { comment: "Agreed for January" },
      },
    ]);
    const answer = screen.getByText("The change has been made.");
    expect(document.activeElement?.contains(answer)).toBe(true);
    expect(within(screen.getByRole("main")).queryAllByRole("button")).toEqual([]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not call an approved request done", async () => {
    serve({
      [`GET ${PATH}`]: () => json(ONE),
      [`POST ${PATH}/approve`]: () => json(approval({ state: "approved", can: [] })),
    });
    await openRequest();
    await press("Approve");
    await press("Approve", dialog());
    expect(posts()[0]!.body).toEqual({});
    expect(screen.getByText("Approved, but not finished")).toBeTruthy();
    expect(screen.queryByText("The change has been made.")).toBeNull();
    expect(screen.getByRole("button", { name: "Read it again" })).toBeTruthy();
  });

  it("sends no rejection without a reason of 12 characters", async () => {
    serve({
      [`GET ${PATH}`]: () => json(ONE),
      [`POST ${PATH}/reject`]: () => json(approval({ state: "rejected", can: [] })),
    });
    await openRequest();
    await press("Reject");
    write("too     short");
    await press("Reject", dialog());
    expect(within(dialog()).getByText(/^Write at least 12 characters/)).toBeTruthy();
    expect(posts()).toEqual([]);
    write("Not before the audit.");
    await press("Reject", dialog());
    expect(posts().map((p) => p.body)).toEqual([{ reason: "Not before the audit." }]);
    expect(screen.getByText("Nothing was changed.")).toBeTruthy();
  });

  it("asks for the second factor with a way back to this page, and repeats nothing", async () => {
    serve({
      [`GET ${PATH}`]: () => json(ONE),
      [`POST ${PATH}/approve`]: () => problem(401, "auth.step_up_required"),
    });
    await openRequest();
    await press("Approve");
    const link = () => within(dialog()).getByRole("link", { name: "Confirm it is you" });
    const back = `/admin/v1/auth/login?return=${encodeURIComponent(`/approvals/${ONE.id}`)}`;
    // Said before anything is typed, because the session names no recent second factor.
    expect(link().getAttribute("href")).toBe(back);
    await press("Approve", dialog());
    expect(posts()).toHaveLength(1);
    expect(within(dialog()).getByRole("alert").textContent).toContain("Nothing has changed.");
    expect(link().getAttribute("href")).toBe(back);
  });

  it("does not ask for a second factor that is recent", async () => {
    const fresh_until = new Date(Date.now() + 60_000).toISOString();
    serve({
      "GET /admin/v1/auth/session": () =>
        json({ ...SESSION, step_up: { ...SESSION.step_up, fresh_until } }),
      [`GET ${PATH}`]: () => json(ONE),
    });
    await openRequest();
    await press("Approve");
    expect(within(dialog()).queryByRole("link")).toBeNull();
  });

  it("claims nothing without an answer, and sends the same decision with the same key", async () => {
    serve({
      [`GET ${PATH}`]: () => json(ONE),
      [`POST ${PATH}/approve`]: () => problem(502, "dependency.unavailable"),
    });
    await openRequest();
    await press("Approve");
    await press("Approve", dialog());
    expect(within(dialog()).getByText("No confirmation arrived")).toBeTruthy();
    expect(dialog().textContent).not.toContain("Nothing has changed");
    await press("Send it again", dialog());
    write("Another text");
    await press("Send it again", dialog());
    const [first, second, third] = posts().map((p) => p.key);
    expect(second).toBe(first);
    expect(third).not.toBe(first);
  });

  it.each([
    [429, "rate_limit.exceeded"],
    [401, "auth.step_up_required"],
    [403, "auth.csrf_invalid"],
    [403, "approval.invalid"],
    [409, "resource.conflict"],
  ])("does not let a later %i %s speak for an attempt without an answer", async (status, code) => {
    let first = true;
    serve({
      [`GET ${PATH}`]: () => json(ONE),
      [`POST ${PATH}/approve`]: () => {
        const answer = first
          ? problem(502, "dependency.unavailable")
          : problem(status, code, { reason: "target_changed" });
        first = false;
        return answer;
      },
    });
    await openRequest();
    await press("Approve");
    await press("Approve", dialog());
    await press("Send it again", dialog());
    expect(dialog().textContent).toContain(
      "The console cannot tell whether your first attempt counts. Read the request again.",
    );
    expect(dialog().textContent).not.toContain("Nothing has changed");
    // The only way on is to read where the request stands.
    const reads = sent.filter((s) => s.call.startsWith("GET")).length;
    await press("Read it again", dialog());
    await screen.findByRole("heading", { level: 1, name: ONE.title });
    expect(sent.filter((s) => s.call.startsWith("GET"))).toHaveLength(reads + 1);
    expect(posts()).toHaveLength(2);
  });

  it.each([
    ["at once", 0],
    ["after an attempt without an answer", 1],
  ])("checks who is signed in after a sign-in elsewhere, %s", async (_, unanswered) => {
    let other = false;
    let tries = 0;
    const somebody = { id: `stf_${"4".repeat(26)}`, name: "Fourth Person" };
    const own = { requested_by: { staff_id: SESSION.staff.id, name: SESSION.staff.name } };
    serve({
      "GET /admin/v1/auth/session": () =>
        json(
          other
            ? { ...SESSION, staff: { ...SESSION.staff, ...somebody }, csrf_token: "token-2" }
            : SESSION,
        ),
      "GET /admin/v1/me": () => json({ ...staffMe("platform_owner"), ...(other ? somebody : {}) }),
      [`GET ${PATH}`]: () =>
        json(approval({ ...own, can: other ? ["approve", "reject"] : ["cancel"] })),
      [`POST ${PATH}/cancel`]: () => {
        if (tries++ < unanswered) return problem(502, "dependency.unavailable");
        other = true;
        return problem(403, "auth.csrf_invalid");
      },
      [`POST ${PATH}/approve`]: () => json(approval({ ...own, state: "executed", can: [] })),
    });
    await openRequest();
    expect(screen.getByRole("main").textContent).toContain("You asked for this");
    await press("Withdraw");
    await press("Withdraw", dialog());
    if (unanswered) await press("Send it again", dialog());
    const before = posts().length;
    await press("Read it again", dialog());

    // The new person, their view of the request, and nothing sent by itself.
    await screen.findByRole("heading", { level: 1, name: ONE.title });
    expect(document.body.textContent).toContain("Fourth Person");
    expect(screen.getByRole("main").textContent).not.toContain("You asked for this");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(posts()).toHaveLength(before);
    expect(posts().every((p) => p.csrf === "token-1")).toBe(true);

    await press("Approve");
    await press("Approve", dialog());
    expect(posts()).toHaveLength(before + 1);
    expect(posts().at(-1)).toMatchObject({ call: `POST ${PATH}/approve`, csrf: "token-2" });
    expect(screen.getByText("The change has been made.")).toBeTruthy();
  });

  describe("explains what a decision does", () => {
    const EFFECT = /^The change is made right away/;

    it("before it is sent, and never after an attempt without an answer", async () => {
      let answer: (r: Response) => void = () => {};
      serve({
        [`GET ${PATH}`]: () => json(ONE),
        [`POST ${PATH}/approve`]: () => new Promise<Response>((resolve) => (answer = resolve)),
      });
      await openRequest();
      await press("Approve");
      expect(within(dialog()).getByText(EFFECT)).toBeTruthy();
      await press("Approve", dialog());
      await act(async () => answer(problem(502, "dependency.unavailable")));
      expect(within(dialog()).getByText("No confirmation arrived")).toBeTruthy();
      expect(within(dialog()).queryByText(EFFECT)).toBeNull();
      expect(dialog().textContent).toContain(ONE.title);
      // The second attempt is on its way, and nobody knows about the first.
      await press("Send it again", dialog());
      expect(posts()).toHaveLength(2);
      expect(within(dialog()).queryByText(EFFECT)).toBeNull();
    });

    it("but not beside the decision of somebody else", async () => {
      serve({
        [`GET ${PATH}`]: () => json(ONE),
        [`POST ${PATH}/approve`]: () =>
          problem(409, "resource.conflict", { reason: "already_decided" }),
      });
      await openRequest();
      await press("Approve");
      expect(within(dialog()).getByText(EFFECT)).toBeTruthy();
      await press("Approve", dialog());
      expect(within(dialog()).getByText("It has already been decided")).toBeTruthy();
      expect(within(dialog()).queryByText(EFFECT)).toBeNull();
      expect(dialog().textContent).toContain(ONE.title);
    });
  });

  it("reads the request again after somebody else decided it", async () => {
    let state: Approval["state"] = "proposed";
    serve({
      [`GET ${PATH}`]: () =>
        json(approval(state === "proposed" ? {} : { state, can: [], decision_reason: "Too late" })),
      [`POST ${PATH}/approve`]: () => {
        state = "rejected";
        return problem(409, "resource.conflict", { reason: "already_decided" });
      },
    });
    await openRequest();
    await press("Approve");
    await press("Approve", dialog());
    expect(within(dialog()).getByText("It has already been decided")).toBeTruthy();
    expect(within(dialog()).queryByRole("button", { name: "Approve" })).toBeNull();
    await press("Read it again", dialog());
    expect(await screen.findByText("Too late")).toBeTruthy();
    expect(posts()).toHaveLength(1);
  });

  it("asks for a sign-in when the session is over", async () => {
    serve({
      [`GET ${PATH}`]: () => json(ONE),
      [`POST ${PATH}/approve`]: () => problem(401, "auth.session_revoked"),
    });
    await openRequest();
    await press("Approve");
    await press("Approve", dialog());
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Your session has ended");
    expect(posts()).toHaveLength(1);
  });

  it("lets no second decision start while a hidden one is on its way", async () => {
    let answer: (r: Response) => void = () => {};
    serve({
      [`GET ${PATH}`]: () => json(ONE),
      [`POST ${PATH}/approve`]: () => new Promise<Response>((resolve) => (answer = resolve)),
    });
    await openRequest();
    await press("Approve");
    await press("Approve", dialog());
    // What Escape does in a browser.
    act(() => (dialog() as HTMLDialogElement).close());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("Your decision is on its way…")).toBeTruthy();
    await press("Reject");
    await press("Approve");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(posts()).toHaveLength(1);
    await act(async () => answer(problem(403, "policy.separation_of_duties")));
    expect((await screen.findByRole("dialog")).textContent).toContain(
      "Somebody else has to decide",
    );
    expect(dialog().textContent).toContain("Approve this request?");
    expect(screen.queryByText("Your decision is on its way…")).toBeNull();
  });
});

describe("the words", () => {
  it("say that nothing has changed only when the API refused", () => {
    const words = (status: number, code: string) =>
      refusal({ status, code, retryable: false, reference: "" }, false);
    for (const [status, code] of [
      [0, ""],
      [500, "internal.error"],
      [502, "dependency.unavailable"],
      [409, "idempotency.in_progress"],
    ] as const) {
      expect(words(status, code).body, code).not.toContain("Nothing has changed");
      expect(words(status, code).next, code).toBe("send");
    }
    expect(words(403, "policy.denied").body).toContain("Nothing has changed");
    expect(words(401, "auth.step_up_required").next).toBe("confirm");
  });

  it("call a change made only when it was carried out", () => {
    const states = ["proposed", "cooling_off", "approved", "rejected", "cancelled", "expired"];
    for (const state of states)
      expect(outcome({ state } as Approval).body, state).not.toContain("has been made");
    expect(outcome({ state: "executed" }).body).toContain("has been made");
  });

  it("do not call every unfinished change failed, nor promise that approving finishes it", () => {
    const { body } = outcome({ state: "approved" });
    expect(body).toContain("A second invitation can wait for some hours");
    expect(body).toContain("If another change stays like this, its last step failed");
    expect(VERDICT.approve.effect).toContain("finishes a few changes afterwards");
  });

  it("count a text as the API does", () => {
    expect(textError("reject", "x".repeat(12))).toBeUndefined();
    expect(textError("approve", "")).toBeUndefined();
    expect(textError("approve", "x".repeat(501))).toBeTruthy();
    expect(textError("approve", "\u{1F512}".repeat(500))).toBeUndefined();
  });
});
