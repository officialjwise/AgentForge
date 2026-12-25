import type { InvitationOffer } from "./account";
import { call, type ApiClient, type ApiResult } from "./client";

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
