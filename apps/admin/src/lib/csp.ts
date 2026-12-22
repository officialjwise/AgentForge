/**
 * Content Security Policy of the staff console (DEC-1D-161, recorded in coordination records not yet published).
 *
 * Scripts run only with the nonce of the response that carries them: there is no 'unsafe-inline'
 * for scripts. `src/proxy.ts` makes a fresh nonce for every request it handles and sends the same
 * policy on the request (Next.js reads the nonce from it and stamps its own scripts) and on the
 * response (the browser enforces it). 'strict-dynamic' lets a nonced script load the chunks it
 * needs, and nothing else.
 *
 * Development adds only what `next dev` needs: 'unsafe-eval' (React's debugging) and WebSocket
 * connections (hot reload). A shipping build (`next build`, either mode) never contains them.
 *
 * Styles keep 'unsafe-inline': React style attributes cannot carry a nonce. That allowance is
 * unchanged by this policy and is a separate decision.
 */

/** 16 random bytes: 128 bits, encoded as 24 base64 characters. */
export const NONCE_BYTES = 16;

const NONCE_FORMAT = /^[A-Za-z0-9+/]{22}==$/;

/** A fresh, unpredictable nonce from the platform's cryptographic random source. */
export function createNonce(): string {
  const bytes = new Uint8Array(NONCE_BYTES);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

export interface CspOptions {
  /** True only for `next dev`. */
  development: boolean;
}

/** The policy for one response. Throws on a value that is not a nonce made by `createNonce`. */
export function buildCsp(nonce: string, { development }: CspOptions): string {
  if (!NONCE_FORMAT.test(nonce)) throw new Error("Refusing a malformed CSP nonce.");
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src 'self'${development ? " ws: wss:" : ""}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "manifest-src 'self'",
    "worker-src 'self' blob:",
  ].join("; ");
}
