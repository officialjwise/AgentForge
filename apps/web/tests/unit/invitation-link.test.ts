import { describe, expect, it, vi } from "vitest";
import { parseInvitationFragment, takeInvitationToken } from "@/lib/invitation-link";

const TOKEN = "inv_sample_7Qk2-Zr9_xYp";

describe("parseInvitationFragment", () => {
  it("reads one token from #token=", () => {
    expect(parseInvitationFragment(`#token=${TOKEN}`)).toBe(TOKEN);
    expect(parseInvitationFragment(`token=${TOKEN}`)).toBe(TOKEN);
  });

  it("rejects a missing, empty, repeated, short, long or unsafe token", () => {
    for (const hash of [
      "",
      "#",
      "#token=",
      "#other=abcdefgh",
      `#token=${TOKEN}&token=${TOKEN}`,
      "#token=short",
      `#token=${"a".repeat(513)}`,
      "#token=abc%2F..%2Fdefgh",
      "#token=<script>xx",
      "#token=abc defgh",
    ]) {
      expect(parseInvitationFragment(hash), hash).toBeNull();
    }
  });

  it("ignores an oversized fragment without parsing it", () => {
    expect(parseInvitationFragment(`#token=${TOKEN}&pad=${"x".repeat(2000)}`)).toBeNull();
  });
});

describe("takeInvitationToken", () => {
  const history = () => ({ state: { kept: true }, replaceState: vi.fn() });

  it("returns the token and removes the fragment, keeping path, query and history state", () => {
    const h = history();
    const token = takeInvitationToken(
      { hash: `#token=${TOKEN}`, pathname: "/auth/invitation", search: "?from=email" },
      h,
    );
    expect(token).toBe(TOKEN);
    expect(h.replaceState).toHaveBeenCalledTimes(1);
    expect(h.replaceState).toHaveBeenCalledWith({ kept: true }, "", "/auth/invitation?from=email");
  });

  it("removes a malformed fragment too, and returns null", () => {
    const h = history();
    expect(
      takeInvitationToken({ hash: "#token=<bad>", pathname: "/auth/invitation", search: "" }, h),
    ).toBeNull();
    expect(h.replaceState).toHaveBeenCalledWith({ kept: true }, "", "/auth/invitation");
  });

  it("does nothing without a fragment", () => {
    const h = history();
    expect(
      takeInvitationToken({ hash: "", pathname: "/auth/invitation", search: "" }, h),
    ).toBeNull();
    expect(h.replaceState).not.toHaveBeenCalled();
  });

  it("writes nothing to browser storage", () => {
    localStorage.clear();
    sessionStorage.clear();
    takeInvitationToken(
      { hash: `#token=${TOKEN}`, pathname: "/auth/invitation", search: "" },
      history(),
    );
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(document.cookie).not.toContain(TOKEN);
  });
});
