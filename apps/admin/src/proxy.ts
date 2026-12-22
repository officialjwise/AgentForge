import { NextResponse, type NextRequest } from "next/server";
import { buildCsp, createNonce } from "@/lib/csp";

/**
 * A fresh CSP nonce for every request (DEC-1D-161, recorded in coordination records not yet published; policy in `src/lib/csp.ts`).
 *
 * The policy goes on the request, where Next.js reads the nonce while rendering and stamps it on its
 * scripts, and on the response, where the browser enforces it. Any policy or `x-nonce` the client
 * sent is replaced, never trusted. A nonce-bearing response is never stored by a shared cache.
 *
 * Every route is dynamically rendered as a result: the root layout reads the nonce from the request
 * headers. Prefetch requests are not excluded, so no document is ever served without the policy.
 */
export function proxy(request: NextRequest) {
  const nonce = createNonce();
  const csp = buildCsp(nonce, { development: process.env.NODE_ENV === "development" });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.delete("content-security-policy-report-only");
  requestHeaders.set("content-security-policy", csp);
  requestHeaders.set("x-nonce", nonce);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export const config = {
  // Static chunks and images carry no document and need no policy of their own.
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
