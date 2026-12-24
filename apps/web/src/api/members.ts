import type { components } from "@agentforge/sdk-typescript";
import type { OrgRole } from "@/lib/roles";
import { page, type Page } from "./account";
import { call, type ApiClient, type ApiResult } from "./client";

/**
 * The people of an organization (docs/api/customer-web-integration.md, "People"). Every answer is
 * the server's: who may change a role, and to which, is decided there (403 `policy.self_elevation`,
 * 403 `policy.denied` with `last_owner`), never from a role name here.
 */

export type Member = components["schemas"]["Member"];

/** The longest search the API accepts (`q`, 1 to 100 characters). */
export const MEMBER_QUERY_MAX = 100;

export interface MemberFilter {
  /** Name or address; blank means everybody. */
  q?: string;
  role?: OrgRole | null;
  cursor?: string | null;
  /** Page size, 1 to 100; the API's default (25) when left out. */
  limit?: number;
}

/** The search as the API takes it: trimmed, cut to its limit, and left out when blank. */
export function memberQuery(filter: MemberFilter): {
  q?: string;
  role?: OrgRole;
  cursor?: string;
  limit?: number;
} {
  const q = (filter.q ?? "").trim().slice(0, MEMBER_QUERY_MAX).trim();
  return {
    ...(q ? { q } : {}),
    ...(filter.role ? { role: filter.role } : {}),
    ...(filter.cursor ? { cursor: filter.cursor } : {}),
    ...(filter.limit ? { limit: Math.min(100, Math.max(1, Math.trunc(filter.limit))) } : {}),
  };
}

export async function listMembers(
  client: ApiClient,
  orgId: string,
  filter: MemberFilter = {},
): Promise<ApiResult<Page<Member>>> {
  return page(
    await call(client, () =>
      client.GET("/api/v1/orgs/{org_id}/members", {
        params: { path: { org_id: orgId }, query: memberQuery(filter) },
      }),
    ),
  );
}

export function getMember(
  client: ApiClient,
  orgId: string,
  userId: string,
): Promise<ApiResult<Member>> {
  return call(client, () =>
    client.GET("/api/v1/orgs/{org_id}/members/{user_id}", {
      params: { path: { org_id: orgId, user_id: userId } },
    }),
  );
}

/**
 * Changes a member's role against the revision it was read at (`If-Match`). Giving a privileged role
 * asks for a recent second factor (401 `auth.step_up_required`); a newer revision answers 412.
 */
export function changeMemberRole(
  client: ApiClient,
  orgId: string,
  member: Pick<Member, "user_id" | "revision">,
  role: OrgRole,
): Promise<ApiResult<Member>> {
  return call(client, () =>
    client.PATCH("/api/v1/orgs/{org_id}/members/{user_id}", {
      params: {
        path: { org_id: orgId, user_id: member.user_id },
        header: { "If-Match": `"${member.revision}"` },
      },
      body: { role },
    }),
  );
}

/** Ends every role and team membership the person has here, case roles included. No body (204). */
export function removeMember(
  client: ApiClient,
  orgId: string,
  userId: string,
): Promise<ApiResult<unknown>> {
  return call(client, () =>
    client.DELETE("/api/v1/orgs/{org_id}/members/{user_id}", {
      params: { path: { org_id: orgId, user_id: userId } },
    }),
  );
}

/** What to call a member: their name, else their address, else a neutral word. */
export function memberName(member: Pick<Member, "name" | "email">): string {
  return member.name || member.email || "This member";
}
