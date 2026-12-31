import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Review } from "@/api/reviews";
import { resetSession } from "@/api/session";
import { LiveConsole } from "@/components/live/LiveConsole";
import { actionWords, kindWords, noteError, refusal, reviewed } from "@/lib/review-words";
import { json, problem, review, SESSION, staffMe } from "./live-answers";

const at = vi.hoisted(() => ({
  pathname: "/approvals/reviews",
  search: "",
  replace: vi.fn(),
}));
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
    const route = all[call + search] ?? all[call];
    if (!route) throw new Error(`Unexpected request: ${call}`);
    return route();
  };
}

const ONE = review();
const TWO = review({
  id: `rvw_${"3".repeat(26)}`,
  kind: "single_operator",
  action: "policy.tighten",
  target: { type: "setting", id: "staff.session.idle" },
  approval_id: `apr_${"3".repeat(26)}`,
  audit_id: `pae_${"3".repeat(26)}`,
});
const LIST = "GET /admin/v1/reviews";
const COMPLETE = `POST /admin/v1/reviews/${ONE.id}/complete`;
const DONE: Partial<Review> = {
  result: "in_order",
  note: "The account was misused.",
  reviewed_by: { staff_id: SESSION.staff.id, name: SESSION.staff.name },
  reviewed_at: "2026-12-28T09:00:00Z",
  can_complete: false,
};
const page = (data: Review[], next_cursor: string | null = null) =>
  json({ data, page: { next_cursor, has_more: next_cursor !== null } });
const posts = () => sent.filter((s) => s.call.startsWith("POST"));
const reads = () => sent.filter((s) => s.call.startsWith("GET"));
const press = (name: string | RegExp, where: HTMLElement = document.body) =>
  act(async () => {
    fireEvent.click(within(where).getByRole("button", { name }));
  });
const dialog = () => screen.getByRole("dialog");
const row = (text: string) =>
  screen.getAllByRole("listitem").find((li) => li.textContent.includes(text))!;
const choose = (value: string) =>
  fireEvent.change(within(dialog()).getByRole("combobox"), { target: { value } });
const write = (text: string) =>
  fireEvent.change(within(dialog()).getByRole("textbox"), { target: { value: text } });
const START = /^Review Suspend a member of staff/;
const NOTE = "The account was misused.";

async function open(search = "", pathname = "/approvals/reviews") {
  at.pathname = pathname;
  at.search = search;
  await act(async () => {
    render(<LiveConsole />);
  });
  await waitFor(() => expect(screen.queryByText(/^(Checking…|Loading )/)).toBeNull());
}
/** Opens the dialog of the first row and fills it in. */
async function fill(result = "in_order", note = NOTE) {
  await press(START);
  choose(result);
  write(note);
}
const record = () => press("Record the review", dialog());

beforeEach(() => {
  resetSession();
  sent.length = 0;
  at.replace.mockClear();
});

describe("the way there", () => {
  const link = () => screen.queryByRole("link", { name: "Reviews" });
  const may = (abilities: unknown) =>
    serve({
      "GET /admin/v1/me": () => json({ ...staffMe("platform_owner"), abilities }),
      "GET /admin/v1/approvals": () => page([]),
    });

  it("is shown when the API lists the reviews for this person", async () => {
    may([{ action: "review.read", class: "read", can: ["read"] }]);
    await open("", "/approvals");
    expect(link()?.getAttribute("href")).toBe("/approvals/reviews");
  });

  it("is not shown otherwise", async () => {
    may([{ action: "approval.read", class: "read", can: ["read"] }]);
    await open("", "/approvals");
    expect(link()).toBeNull();
  });
});

describe("the list", () => {
  it("asks once for what waits, and says what was done, by whom and why it is here", async () => {
    serve({ [LIST]: () => page([ONE, TWO]) });
    await open();
    expect(sent.map((s) => s.call)).toEqual(["GET /admin/v1/reviews?state=open&limit=25"]);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Reviews");
    const one = row("Suspend a member of staff");
    for (const text of ["Third Person", "Done at once", ONE.audit_id, ONE.target.id])
      expect(one.textContent).toContain(text);
    expect(within(one).queryByRole("link")).toBeNull();
    const two = row("Make a setting stricter");
    expect(two.textContent).toContain("One person alone");
    expect(within(two).getByRole("link", { name: "See the request" }).getAttribute("href")).toBe(
      `/approvals/${TWO.approval_id}`,
    );
  });

  it("offers a review exactly where the API allows it", async () => {
    const own = { actor: { staff_id: SESSION.staff.id, name: SESSION.staff.name } };
    serve({
      [LIST]: () => page([ONE, { ...TWO, ...own, can_complete: false }]),
    });
    await open();
    expect(within(row("Suspend a member")).getByRole("button", { name: START })).toBeTruthy();
    const mine = row("Make a setting stricter");
    expect(within(mine).queryByRole("button")).toBeNull();
    expect(mine.textContent).toContain("You did this, so somebody else has to review it.");
    expect(row("Suspend a member").textContent).not.toContain("You did this");
  });

  it("shows what somebody found, and no control", async () => {
    serve({
      [LIST]: () => page([review({ ...DONE, result: "follow_up", note: "Tell the customer." })]),
    });
    await open("view=completed");
    expect(sent[0]!.call).toContain("state=completed");
    const text = row("Suspend a member").textContent;
    for (const part of [
      "Something remains to be done",
      "Reviewed by Test Person at 2026-12-28 09:00 UTC: Tell the customer.",
    ])
      expect(text).toContain(part);
    expect(within(row("Suspend a member")).queryByRole("button")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "To review" }));
    expect(at.replace).toHaveBeenCalledExactlyOnceWith("/approvals/reviews?view=open", {
      scroll: false,
    });
  });

  it("never shows a failed read as an empty list, and reads again only when asked", async () => {
    serve({ [LIST]: () => problem(502, "dependency.unavailable") });
    await open();
    expect(screen.getByRole("alert").textContent).toContain("cannot read the reviews now");
    expect(screen.queryByText("Nothing here")).toBeNull();
    expect(sent).toHaveLength(1);
    serve({ [LIST]: () => page([]) });
    await press("Try again");
    expect(await screen.findByText("Nothing waits for a review.")).toBeTruthy();
    expect(sent).toHaveLength(2);
  });
});

describe("reviewing", () => {
  it("sends one review with its key and token, and says what the API recorded", async () => {
    serve({ [LIST]: () => page([ONE, TWO]), [COMPLETE]: () => json(review(DONE)) });
    await open();
    await fill("in_order", "  The account\nwas   misused. ");
    expect(posts()).toEqual([]);
    await record();
    expect(posts()).toEqual([
      {
        call: COMPLETE,
        key: expect.stringMatching(/^[0-9a-f-]{36}$/) as string,
        csrf: SESSION.csrf_token,
        body: { result: "in_order", note: NOTE },
      },
    ]);
    const answer = screen.getByText("It is recorded as in order.");
    expect(document.activeElement?.contains(answer)).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
    const done = row("Suspend a member");
    expect(done.textContent).toContain("Reviewed by Test Person");
    expect(within(done).queryByRole("button")).toBeNull();
    // The other one still waits, and the list was not read again.
    expect(within(row("Make a setting stricter")).getByRole("button")).toBeTruthy();
    expect(reads()).toHaveLength(1);
  });

  it("sends nothing without a result and a note of 12 characters", async () => {
    serve({ [LIST]: () => page([ONE]), [COMPLETE]: () => json(review(DONE)) });
    await open();
    await press(START);
    await record();
    expect(within(dialog()).getByText("Choose a result.")).toBeTruthy();
    expect(within(dialog()).getByText("Write at least 12 characters.")).toBeTruthy();
    write(NOTE);
    await record();
    choose("follow_up");
    write("too     short");
    await record();
    expect(posts()).toEqual([]);
    write("Tell the customer.");
    await record();
    expect(posts().map((p) => p.body)).toEqual([
      { result: "follow_up", note: "Tell the customer." },
    ]);
  });

  it("does not say that what remains to be done has started", async () => {
    serve({
      [LIST]: () => page([ONE]),
      [COMPLETE]: () => json(review({ ...DONE, result: "follow_up" })),
    });
    await open();
    await fill("follow_up");
    expect(within(dialog()).getByRole("textbox", { name: "What remains to be done" })).toBeTruthy();
    await record();
    expect(screen.getByRole("main").textContent).toContain("it starts nothing by itself");
  });

  it("asks for the second factor with a way back to the reviews", async () => {
    serve({
      [LIST]: () => page([ONE]),
      [COMPLETE]: () => problem(401, "auth.step_up_required"),
    });
    await open();
    await fill();
    await record();
    expect(posts()).toHaveLength(1);
    expect(within(dialog()).getByRole("alert").textContent).toContain("Nothing has changed.");
    expect(
      within(dialog()).getByRole("link", { name: "Confirm it is you" }).getAttribute("href"),
    ).toBe(`/admin/v1/auth/login?return=${encodeURIComponent("/approvals/reviews")}`);
  });

  it("claims nothing without an answer, and gives another result another key", async () => {
    serve({
      [LIST]: () => page([ONE]),
      [COMPLETE]: () => problem(502, "dependency.unavailable"),
    });
    await open();
    await fill();
    await record();
    expect(within(dialog()).getByText("No confirmation arrived")).toBeTruthy();
    expect(dialog().textContent).not.toContain("Nothing has changed");
    await press("Send it again", dialog());
    choose("follow_up");
    await press("Send it again", dialog());
    const [first, second, third] = posts().map((p) => p.key);
    expect(second).toBe(first);
    expect(third).not.toBe(first);
  });

  describe("explains what a review does", () => {
    const EFFECT = "A review records your result and your note. It changes nothing else.";

    it("before it is sent, and never after an attempt without an answer", async () => {
      let answer: (r: Response) => void = () => {};
      serve({
        [LIST]: () => page([ONE]),
        [COMPLETE]: () => new Promise<Response>((resolve) => (answer = resolve)),
      });
      await open();
      await fill();
      expect(within(dialog()).getByText(EFFECT)).toBeTruthy();
      await record();
      await act(async () => answer(problem(502, "dependency.unavailable")));
      expect(within(dialog()).getByText("No confirmation arrived")).toBeTruthy();
      expect(within(dialog()).queryByText(EFFECT)).toBeNull();
      // No word boundary before "It": the hint follows its label without a space.
      expect(dialog().textContent).not.toMatch(/\b(is|are|was|were|been) recorded\b|It stays/);
      expect(dialog().textContent).toContain(ONE.target.id);
      // The second attempt is on its way, and nobody knows about the first.
      await press("Send it again", dialog());
      expect(posts()).toHaveLength(2);
      expect(within(dialog()).queryByText(EFFECT)).toBeNull();
    });

    it("but not beside the review of somebody else", async () => {
      serve({
        [LIST]: () => page([ONE]),
        [COMPLETE]: () => problem(409, "resource.conflict", { reason: "already_done" }),
      });
      await open();
      await fill();
      expect(within(dialog()).getByText(EFFECT)).toBeTruthy();
      await record();
      expect(within(dialog()).getByText("It has already been reviewed")).toBeTruthy();
      expect(within(dialog()).queryByText(EFFECT)).toBeNull();
      expect(dialog().textContent).toContain(ONE.target.id);
    });
  });

  it("does not let a later refusal speak for an attempt without an answer", async () => {
    let first = true;
    serve({
      [LIST]: () => page([ONE]),
      [COMPLETE]: () => {
        const answer = first
          ? problem(502, "dependency.unavailable")
          : problem(409, "resource.conflict", { reason: "already_done" });
        first = false;
        return answer;
      },
    });
    await open();
    await fill();
    await record();
    await press("Send it again", dialog());
    expect(dialog().textContent).toContain("cannot tell whether your first attempt counts");
    expect(dialog().textContent).not.toContain("It has already been reviewed");
  });

  it("reads the list from the start after somebody else was first", async () => {
    let waiting = [ONE, TWO];
    serve({
      [LIST]: () => page(waiting),
      [COMPLETE]: () => {
        waiting = [TWO];
        return problem(409, "resource.conflict", { reason: "already_done" });
      },
    });
    await open();
    await fill();
    await record();
    expect(within(dialog()).getByText("It has already been reviewed")).toBeTruthy();
    expect(within(dialog()).queryByRole("textbox")).toBeNull();
    await press("Read the list again", dialog());
    await waitFor(() => expect(screen.queryByRole("button", { name: START })).toBeNull());
    expect(await screen.findByText("Make a setting stricter")).toBeTruthy();
    expect(reads().map((s) => s.call)).toEqual([
      "GET /admin/v1/reviews?state=open&limit=25",
      "GET /admin/v1/reviews?state=open&limit=25",
    ]);
    expect(posts()).toHaveLength(1);
  });

  it("checks who is signed in after a sign-in elsewhere", async () => {
    let sessions = 0;
    serve({
      "GET /admin/v1/auth/session": () => {
        sessions++;
        return json(SESSION);
      },
      [LIST]: () => page([ONE]),
      [COMPLETE]: () => problem(403, "auth.csrf_invalid"),
    });
    await open();
    await fill();
    await record();
    expect(sessions).toBe(1);
    await press("Read the list again", dialog());
    await screen.findByRole("button", { name: START });
    expect(sessions).toBe(2);
    expect(posts()).toHaveLength(1);
  });

  it("lets no second review start while a hidden one is on its way", async () => {
    let answer: (r: Response) => void = () => {};
    serve({
      [LIST]: () => page([ONE, TWO]),
      [COMPLETE]: () => new Promise<Response>((resolve) => (answer = resolve)),
    });
    await open();
    await fill();
    await record();
    // What Escape does in a browser.
    act(() => (dialog() as HTMLDialogElement).close());
    expect(screen.getByText("Your review is on its way…")).toBeTruthy();
    for (const button of within(screen.getByRole("main")).getAllByRole("button", {
      name: /^Review/,
    }))
      await act(async () => {
        fireEvent.click(button);
      });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(posts()).toHaveLength(1);
    await act(async () => answer(problem(403, "policy.separation_of_duties")));
    expect((await screen.findByRole("dialog")).textContent).toContain(
      "Somebody else has to review it",
    );
    expect(screen.queryByText("Your review is on its way…")).toBeNull();
  });

  describe("while the view changes", () => {
    /** Sends a review, closes its dialog as Escape does, and goes to the other view and back. */
    async function leaveAndReturn(answer: () => Response, back = true) {
      let arrive: () => void = () => {};
      // Each view has its own list, and what is recorded moves from one to the other.
      const recorded: Review[] = [];
      serve({
        [LIST]: () => page([ONE, TWO]),
        [`${LIST}?state=completed&limit=25`]: () => page(recorded),
        [COMPLETE]: () => new Promise<Response>((resolve) => (arrive = () => resolve(answer()))),
      });
      at.search = "";
      let view!: ReturnType<typeof render>;
      await act(async () => {
        view = render(<LiveConsole />);
      });
      await screen.findByRole("button", { name: START });
      await fill();
      await record();
      act(() => (dialog() as HTMLDialogElement).close());
      for (const search of back ? ["view=completed", "view=open"] : ["view=completed"]) {
        at.search = search;
        await act(async () => view.rerender(<LiveConsole />));
        await screen.findByText(
          search === "view=open" ? "Make a setting stricter" : "Nobody has reviewed anything yet.",
        );
        expect(screen.getByText("Your review is on its way…")).toBeTruthy();
      }
      return () =>
        act(async () => {
          recorded.push(review(DONE));
          arrive();
        });
    }

    it("still says that no confirmation arrived, and lets no second review start", async () => {
      const arrive = await leaveAndReturn(() => problem(502, "dependency.unavailable"));
      for (const button of within(screen.getByRole("main")).getAllByRole("button", {
        name: /^Review/,
      }))
        await act(async () => {
          fireEvent.click(button);
        });
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(posts()).toHaveLength(1);
      await arrive();
      expect(within(dialog()).getByText("No confirmation arrived")).toBeTruthy();
      expect(posts()).toHaveLength(1);
      // The same review again is the same one for the API.
      await press("Send it again", dialog());
      expect(posts()[1]!.key).toBe(posts()[0]!.key);
    });

    it("still says what was recorded, in the other view too", async () => {
      const arrive = await leaveAndReturn(() => json(review(DONE)), false);
      const before = reads().length;
      await arrive();
      const answer = screen.getByText("Reviewed: Suspend a member of staff");
      expect(document.activeElement?.contains(answer)).toBe(true);
      expect(screen.queryByText("Your review is on its way…")).toBeNull();
      // The list of this view was read before the answer, so it is read once more.
      expect(await screen.findByText(/^Reviewed by Test Person/)).toBeTruthy();
      expect(screen.queryByText("Nobody has reviewed anything yet.")).toBeNull();
      expect(reads()).toHaveLength(before + 1);
      expect(posts()).toHaveLength(1);
    });
  });
});

describe("the words", () => {
  it("say that nothing has changed only when the API refused", () => {
    const words = (status: number, code: string) =>
      refusal({ status, code, retryable: false, reference: "" }, false);
    for (const [status, code] of [
      [0, ""],
      [502, "dependency.unavailable"],
      [409, "idempotency.in_progress"],
    ] as const)
      expect(words(status, code).body, code).not.toContain("Nothing has changed");
    expect(words(403, "policy.separation_of_duties").body).toContain("Nothing has changed");
  });

  it("do not say whose review counts when it has already been reviewed", () => {
    const { body } = refusal(
      { status: 409, code: "resource.conflict", retryable: false, reference: "" },
      false,
    );
    expect(body).toBe("Who reviewed it, and with what result, is under Reviewed.");
  });

  it("show what this console does not know as the API wrote it", () => {
    expect(actionWords("staff.new_thing")).toBe("staff new thing");
    expect(kindWords("new_kind")).toBe("new kind");
    expect(
      reviewed({ action: "staff.suspend", result: "later" as Review["result"] }).body,
    ).toContain("does not know");
  });

  it("count a note as the API does", () => {
    expect(noteError("x".repeat(12))).toBeUndefined();
    expect(noteError(` ${"x".repeat(11)} `)).toBeTruthy();
    expect(noteError("\u{1F512}".repeat(500))).toBeUndefined();
    expect(noteError("x".repeat(501))).toBeTruthy();
  });
});
