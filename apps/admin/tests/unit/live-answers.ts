import type { StaffMe } from "@/api/roles";
import type { StaffSession } from "@/api/session";

/** Answers of the administration API for tests, in the shapes of its contract. */
export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

export const problem = (status: number, code: string, more: Record<string, unknown> = {}) =>
  new Response(
    JSON.stringify({
      type: "about:blank",
      title: "Refused",
      status,
      code,
      retryable: false,
      correlation_id: `ref-${status}`,
      ...more,
    }),
    { status, headers: { "Content-Type": "application/problem+json" } },
  );

const ID = "0".repeat(26);

export const SESSION: StaffSession = {
  staff: { id: `stf_${ID}`, name: "Test Person", email: "person@staff.example" },
  csrf_token: "token-1",
  signed_in_at: "2026-12-27T10:00:00Z",
  acr: "mfa",
  step_up: { acr: "mfa", window_seconds: 300, fresh_until: null },
  expires_at: "2026-12-27T18:00:00Z",
  idle_timeout_seconds: 900,
};

export function staffMe(...roles: string[]): StaffMe {
  return {
    ...SESSION.staff,
    roles: roles.map((role) => ({
      id: `sga_${ID}`,
      role,
      origin: "api",
      granted_at: "2026-12-01T10:00:00Z",
      expires_at: null,
    })),
    abilities: [],
    policy_version: "test",
    created_at: "2026-12-01T10:00:00Z",
  } as StaffMe;
}
