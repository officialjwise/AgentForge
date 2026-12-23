import type { KeyObject } from "node:crypto";
import type { Identity } from "../config/config";
// One place to sign in: an issuer, the clients of one application and where that application lives.
// Customers and staff each get their own, with separate keys, cookies and tables.
export interface Realm {
  readonly issuer: string;
  readonly audience: string;
  readonly webClient: string;
  // Clients whose tokens may act for a person.
  readonly userClients: readonly string[];
  readonly clientKey: KeyObject;
  readonly apiKey: KeyObject;
  readonly timeout: number;
  // The web application's server forwards /api to this process, so a cookie set here is its cookie.
  readonly webOrigin: string;
  readonly paths: {
    readonly callback: string;
    readonly signIn: string;
    readonly signedOut: string;
  };
  readonly cookies: {
    readonly session: string;
    readonly login: string;
    // Removed as well when someone signs out.
    readonly others: readonly string[];
  };
  // What a sign-in must have proved to be worth anything here. Undefined: no more than who it is.
  readonly demand?: "mfa" | "phr";
  // Which statements of the provider count as resistant to phishing. Without the list none does.
  readonly resistant?: { readonly acr: readonly string[]; readonly amr: readonly string[] };
}
export const customers = (id: Identity): Realm => ({
  ...id,
  paths: {
    callback: "/api/v1/auth/callback",
    signIn: "/auth/sign-in",
    signedOut: "/auth/signed-out",
  },
  cookies: { session: "af_session", login: "af_login_", others: ["af_invitation"] },
});
