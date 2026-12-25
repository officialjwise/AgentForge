import { call, newIdempotencyKey, type ApiClient, type ApiResult } from "./client";
import type { components } from "@agentforge/sdk-typescript";

/**
 * The person's own account (docs/api/customer-web-integration.md, "Account"): profile, sessions,
 * organizations and the invitations addressed to them. Every read is fresh; every change goes
 * through `call`, so it carries the CSRF token and is repeated once after `auth.csrf_invalid`.
 */

export type Me = components["schemas"]["Me"];
export type AccountSession = components["schemas"]["AccountSession"];
export type Membership = components["schemas"]["Membership"];
export type InvitationOffer = components["schemas"]["InvitationOffer"];
export type OrganizationRole = Membership["role"];
export type Organization = components["schemas"]["Organization"];

/** One page of a list, and where the next one starts. */
export interface Page<T> {
  data: T[];
  nextCursor: string | null;
}

/** A cursor page of the API as the screens use it. */
export function page<T>(result: ApiResult<{ data: T[]; page: { next_cursor: string | null } }>) {
  return result.ok
    ? ({
        ok: true,
        data: { data: result.data.data, nextCursor: result.data.page.next_cursor },
        response: result.response,
      } as const)
    : result;
}

export function getMe(client: ApiClient): Promise<ApiResult<Me>> {
  return call(client, () => client.GET("/api/v1/me"));
}

/** The fields this app may change. The full name and the address belong to the identity provider. */
export interface ProfileChange {
  display_name: string | null;
  title: string | null;
  time_zone: string | null;
}

/**
 * Saves the profile against the revision it was read at (`If-Match`). A newer revision on the
 * server answers 412 `precondition.failed`; nothing is merged.
 */
export function updateMe(
  client: ApiClient,
  revision: number,
  change: ProfileChange,
): Promise<ApiResult<Me>> {
  return call(client, () =>
    client.PATCH("/api/v1/me", {
      params: { header: { "If-Match": `"${revision}"` } },
      body: change,
    }),
  );
}

/**
 * Remembers the organization that opens first next time. A convenience that gives no right; the
 * server accepts only an organization of this person's.
 */
export function rememberOrganization(
  client: ApiClient,
  revision: number,
  orgId: string,
): Promise<ApiResult<Me>> {
  return call(client, () =>
    client.PATCH("/api/v1/me", {
      params: { header: { "If-Match": `"${revision}"` } },
      body: { last_organization_id: orgId },
    }),
  );
}

export async function listMySessions(
  client: ApiClient,
  cursor: string | null = null,
): Promise<ApiResult<Page<AccountSession>>> {
  const query = cursor ? { cursor } : {};
  return page(await call(client, () => client.GET("/api/v1/me/sessions", { params: { query } })));
}

/** Ends another sign-in of this person. Needs a sign-in from the last 15 minutes. */
export function endMySession(client: ApiClient, sessionId: string): Promise<ApiResult<unknown>> {
  return call(client, () =>
    client.DELETE("/api/v1/me/sessions/{session_id}", {
      params: { path: { session_id: sessionId } },
    }),
  );
}

/** Ends every sign-in of this person except this one. Needs a sign-in from the last 15 minutes. */
export function endOtherSessions(client: ApiClient): Promise<ApiResult<unknown>> {
  return call(client, () => client.POST("/api/v1/me/sessions/revoke-others"));
}

export async function listMyOrganizations(
  client: ApiClient,
  cursor: string | null = null,
  limit?: number,
): Promise<ApiResult<Page<Membership>>> {
  const query = { ...(cursor ? { cursor } : {}), ...(limit ? { limit } : {}) };
  return page(
    await call(client, () => client.GET("/api/v1/me/organizations", { params: { query } })),
  );
}

/** Leaves an organization. The last owner is refused (403 `policy.denied`, `last_owner`). */
export function leaveOrganization(client: ApiClient, orgId: string): Promise<ApiResult<unknown>> {
  return call(client, () =>
    client.POST("/api/v1/orgs/{org_id}/leave", { params: { path: { org_id: orgId } } }),
  );
}

export async function listMyInvitations(
  client: ApiClient,
  cursor: string | null = null,
): Promise<ApiResult<Page<InvitationOffer>>> {
  const query = cursor ? { cursor } : {};
  return page(
    await call(client, () => client.GET("/api/v1/me/invitations", { params: { query } })),
  );
}

/**
 * Accepts or declines an invitation addressed to this person, by its ID. `key` is the
 * `Idempotency-Key` of this one decision: pass the same key when the same answer is sent again.
 * Accepting gives the organization joined; declining gives null.
 */
export async function answerInvitation(
  client: ApiClient,
  answer: "accept" | "decline",
  invitationId: string,
  key: string = newIdempotencyKey(),
): Promise<ApiResult<Organization | null>> {
  const init = {
    params: { header: { "Idempotency-Key": key } },
    body: { invitation_id: invitationId },
  };
  if (answer === "accept")
    return call(client, () => client.POST("/api/v1/invitations/accept", init));
  const result = await call(client, () => client.POST("/api/v1/invitations/decline", init));
  return result.ok ? { ok: true, data: null, response: result.response } : result;
}
