import type { components } from "@agentforge/sdk-typescript";
import type { OrgRole } from "@/lib/roles";
import { page, type InvitationOffer, type Page } from "./account";
import { call, newIdempotencyKey, type ApiClient, type ApiResult } from "./client";

/**
 * An invitation reached by its link (docs/api/customer-web-integration.md, "invitation"). The token
 * is sent once, in a request body, and then forgotten: the API remembers the invitation in a
 * short-lived cookie during sign-in, and answering it afterwards goes by its ID. Every link that
 * can't be used answers 404, so the page never says why.
 */

/** Reads the invitation behind a link. Needs no session; sets the cookie that remembers it. */
export function lookupInvitation(
  client: ApiClient,
  token: string,
): Promise<ApiResult<InvitationOffer>> {
  return call(client, () => client.POST("/api/v1/invitations/lookup", { body: { token } }));
}

/** The invitation remembered from a link opened in this browser, for somebody signed in. */
export function pendingInvitation(client: ApiClient): Promise<ApiResult<InvitationOffer>> {
  return call(client, () => client.GET("/api/v1/invitations/pending"));
}

/** Whether the address an invitation went to is the signed-in person's. Addresses compare without case. */
export function invitedHere(offer: InvitationOffer, email: string | null): boolean {
  return email !== null && offer.email.toLowerCase() === email.toLowerCase();
}

/* An organization's own invitations (People › Invitations) -------------------------------------- */

export type Invitation = components["schemas"]["Invitation"];
export type InvitationStatus = Invitation["status"];

/** The address rule of the contract (`CreateInvitation.email`), checked before sending. */
export const INVITATION_EMAIL =
  /^[^\s@"<>(),:;\\\u0000-\u001f]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z0-9-]{2,63}$/;
export const INVITATION_EMAIL_MIN = 6;
export const INVITATION_EMAIL_MAX = 254;

/** Pending invitations only, or every invitation including past ones. */
export async function listInvitations(
  client: ApiClient,
  orgId: string,
  {
    status = null,
    cursor = null,
  }: { status?: InvitationStatus | null; cursor?: string | null } = {},
): Promise<ApiResult<Page<Invitation>>> {
  const query = { ...(status ? { status } : {}), ...(cursor ? { cursor } : {}) };
  return page(
    await call(client, () =>
      client.GET("/api/v1/orgs/{org_id}/invitations", {
        params: { path: { org_id: orgId }, query },
      }),
    ),
  );
}

/**
 * Invites an address with a role. The API sends the email; the link is never returned here. `key`
 * is the `Idempotency-Key` of this one invitation: sending the same body again after a lost answer
 * reuses it, so nobody is invited twice.
 */
export function createInvitation(
  client: ApiClient,
  orgId: string,
  body: { email: string; role: OrgRole },
  key: string = newIdempotencyKey(),
): Promise<ApiResult<Invitation>> {
  return call(client, () =>
    client.POST("/api/v1/orgs/{org_id}/invitations", {
      params: { path: { org_id: orgId }, header: { "Idempotency-Key": key } },
      body,
    }),
  );
}

/**
 * A new link and a new expiry; the former link stops working. Sending again within a minute
 * answers 429 (docs/api/customer-web-integration.md).
 */
export function resendInvitation(
  client: ApiClient,
  orgId: string,
  invitationId: string,
  key: string = newIdempotencyKey(),
): Promise<ApiResult<Invitation>> {
  return call(client, () =>
    client.POST("/api/v1/orgs/{org_id}/invitations/{invitation_id}/resend", {
      params: {
        path: { org_id: orgId, invitation_id: invitationId },
        header: { "Idempotency-Key": key },
      },
    }),
  );
}

/** Withdraws a pending invitation: its link stops working. No body (204). */
export function revokeInvitation(
  client: ApiClient,
  orgId: string,
  invitationId: string,
): Promise<ApiResult<unknown>> {
  return call(client, () =>
    client.DELETE("/api/v1/orgs/{org_id}/invitations/{invitation_id}", {
      params: { path: { org_id: orgId, invitation_id: invitationId } },
    }),
  );
}

/** The address as sent: trimmed, otherwise as typed (the API compares addresses without case). */
export function invitationEmail(value: string): string {
  return value.trim();
}

/**
 * Why an address can't be sent, or null. The API still checks it, and the seats, members and
 * duplicates.
 */
export function invitationEmailError(value: string): string | null {
  const v = invitationEmail(value);
  if (!v) return "Enter an email address.";
  if (
    v.length < INVITATION_EMAIL_MIN ||
    v.length > INVITATION_EMAIL_MAX ||
    !INVITATION_EMAIL.test(v)
  )
    return "Enter a complete email address, with an @ and a domain.";
  return null;
}

/** What is known about the email, from `delivery`; null means nobody knows any more, so nothing. */
export function deliveryNote(delivery: Invitation["delivery"]): string | null {
  switch (delivery) {
    case "queued":
      return "Email queued";
    case "sent":
      return "Email sent";
    case "failed":
      return "Email not delivered";
    default:
      return null;
  }
}
