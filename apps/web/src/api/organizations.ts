import type { components } from "@agentforge/sdk-typescript";
import { getMe, listMyOrganizations, type Me, type Membership, type Organization } from "./account";
import { call, newIdempotencyKey, type ApiClient, type ApiResult } from "./client";
import { isReservedOrgSlug } from "@/lib/org-address";
import { pendingInvitation } from "./invitations";

/**
 * Organizations (docs/api/customer-web-integration.md, "select-organization" and
 * "create-organization"): creating one, the personal workspace, reading one, and the notices of
 * the platform. An organization is reached by its ID; the address (slug) is only for the URL.
 */

export type { Organization };
export type Notices = components["schemas"]["Notices"];
export type Notice = components["schemas"]["Notice"];

/**
 * Creates an organization with this person as its owner. `key` is the `Idempotency-Key` of this one
 * request: send the same key only with the same name and address.
 */
export function createOrganization(
  client: ApiClient,
  body: { name: string; slug: string },
  key: string = newIdempotencyKey(),
): Promise<ApiResult<Organization>> {
  return call(client, () =>
    client.POST("/api/v1/orgs", { params: { header: { "Idempotency-Key": key } }, body }),
  );
}

/**
 * The personal workspace: created the first time, the same one after that. It needs a confirmed
 * email address. Only when the person asks for it, never on their behalf.
 */
export function ensurePersonalWorkspace(client: ApiClient): Promise<ApiResult<Organization>> {
  return call(client, () => client.PUT("/api/v1/me/personal-workspace"));
}

export function getOrganization(
  client: ApiClient,
  orgId: string,
): Promise<ApiResult<Organization>> {
  return call(client, () =>
    client.GET("/api/v1/orgs/{org_id}", { params: { path: { org_id: orgId } } }),
  );
}

/** What the platform says to everybody: maintenance, incidents, and whether changes are paused. */
export function listNotices(client: ApiClient): Promise<ApiResult<Notices>> {
  return call(client, () => client.GET("/api/v1/notices"));
}

/** How many pages of 100 are read to find an organization by its address. */
export const MEMBERSHIP_PAGES = 5;

/**
 * Finds this person's organization by its address, reading their memberships a page of 100 at a
 * time, at most `MEMBERSHIP_PAGES` pages. Null when it is not among them: the URL then shows the
 * same state as an organization that does not exist, so it says nothing about other people's
 * organizations.
 */
export async function findMembership(
  client: ApiClient,
  slug: string,
): Promise<ApiResult<Membership | null>> {
  let cursor: string | null = null;
  for (let pageNo = 1; ; pageNo++) {
    const result = await listMyOrganizations(client, cursor, 100);
    if (!result.ok) return result;
    const found = result.data.data.find((m) => m.slug === slug) ?? null;
    cursor = result.data.nextCursor;
    if (found || !cursor || pageNo === MEMBERSHIP_PAGES)
      return { ok: true, data: found, response: result.response };
  }
}

export const SELECT_ORGANIZATION = "/auth/select-organization";

export const INVITATION_PAGE = "/auth/invitation";

/**
 * Where the root opens: the organization chosen last, when the person still belongs to it, and
 * otherwise the page for choosing one. Only the first 100 memberships are looked at.
 */
export function firstDestination(me: Me, memberships: readonly Membership[]): string {
  const last = me.last_organization_id
    ? memberships.find((m) => m.id === me.last_organization_id)
    : undefined;
  return last && !isReservedOrgSlug(last.slug) ? `/${last.slug}` : SELECT_ORGANIZATION;
}

/**
 * Where the root opens. An invitation opened from its link before signing in comes first, so
 * somebody who signed in to accept it returns to it; a failure to read it hides nothing else.
 */
export async function openFirst(client: ApiClient): Promise<ApiResult<string>> {
  const pending = await pendingInvitation(client);
  if (pending.ok) return { ok: true, data: INVITATION_PAGE, response: pending.response };
  const me = await getMe(client);
  if (!me.ok) return me;
  if (!me.data.last_organization_id)
    return { ok: true, data: SELECT_ORGANIZATION, response: me.response };
  const page = await listMyOrganizations(client, null, 100);
  if (!page.ok) return page;
  return { ok: true, data: firstDestination(me.data, page.data.data), response: page.response };
}
